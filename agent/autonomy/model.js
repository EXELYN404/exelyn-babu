/* global URL */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');

function config(overrides = {}) {
  const store = require('./store');
  return { ...store.getConfig().model, ...overrides };
}

function binary(cfg) {
  if (cfg.binary) return cfg.binary;
  if (process.env.EXELYN_LLAMA_BIN) return process.env.EXELYN_LLAMA_BIN;
  return 'llama-cli';
}

function expand(value) {
  const text = String(value || '');
  if (text === '~') return os.homedir();
  if (text.startsWith('~/')) return path.join(os.homedir(), text.slice(2));
  if (text.startsWith('$HOME/')) return path.join(os.homedir(), text.slice(6));
  return text;
}

function modelPath(cfg) {
  return expand(cfg.modelPath || process.env.EXELYN_LOCAL_MODEL || '');
}

function url(cfg) {
  return cfg.url || process.env.EXELYN_LLAMA_URL || '';
}

function detect(overrides = {}) {
  const cfg = config(overrides);
  const model = modelPath(cfg);
  const endpoint = url(cfg);
  const bin = binary(cfg);
  const available = Boolean(endpoint || (model && fs.existsSync(model)));
  return {
    available,
    enabled: Boolean(cfg.enabled),
    mode: endpoint ? 'http' : 'cli',
    binary: bin,
    model,
    modelName: model ? path.basename(model) : '',
    url: endpoint,
    context: Number(cfg.context) || 512,
    threads: Number(cfg.threads) || 2,
    maxTokens: Number(cfg.maxTokens) || 192,
    reason: available ? '' : 'set EXELYN_LOCAL_MODEL atau EXELYN_LLAMA_URL',
  };
}

function postJson(endpoint, payload, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(endpoint);
    } catch (err) {
      resolve({ ok: false, error: err.message });
      return;
    }
    const lib = target.protocol === 'https:' ? https : http;
    const body = JSON.stringify(payload);
    const req = lib.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      timeout: timeoutMs,
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data: JSON.parse(data) });
        } catch {
          resolve({ ok: false, error: `HTTP ${res.statusCode}` });
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (err) => resolve({ ok: false, error: err.message }));
    req.write(body);
    req.end();
  });
}

function runCli(cfg, prompt) {
  const info = detect(cfg);
  if (!info.available || info.mode !== 'cli') return Promise.resolve({ ok: false, error: info.reason || 'model tidak tersedia' });
  const args = [
    '-m', info.model,
    '-p', prompt,
    '-n', String(info.maxTokens),
    '-c', String(info.context),
    '-t', String(info.threads),
    '--temp', '0.2',
    '--no-display-prompt',
  ];
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(info.binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      resolve({ ok: false, error: err.message });
      return;
    }
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
    }, 60000);
    child.stdout?.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        resolve({ ok: false, error: stderr.trim().slice(-500) || `exit ${code}` });
        return;
      }
      resolve({ ok: true, text: stdout.trim().slice(0, 4000) });
    });
  });
}

async function generate(prompt, overrides = {}) {
  const cfg = config(overrides);
  const info = detect(cfg);
  if (!info.available) return { ok: false, error: info.reason, model: info.modelName };
  if (info.mode === 'http') {
    const response = await postJson(info.url, {
      prompt,
      n_predict: info.maxTokens,
      temperature: 0.2,
      stop: ['</s>', '\nUser:', '\nUSER:'],
    }, 60000);
    if (!response.ok) return { ok: false, error: response.error || 'model error', model: info.modelName };
    const text = response.data?.content || response.data?.response || '';
    return { ok: true, text: String(text).trim().slice(0, 4000), model: info.modelName };
  }
  const result = await runCli(cfg, prompt);
  return { ...result, model: info.modelName };
}

function fallbackSummary(report) {
  const lines = [
    `${report.feature}: ${report.status}`,
    report.summary,
  ];
  if (report.error) lines.push(`Error: ${report.error}`);
  if (report.actions?.length) lines.push(`Aksi: ${report.actions.slice(0, 3).join('; ')}`);
  return lines.filter(Boolean).join('\n');
}

async function summarizeReport(report, overrides = {}) {
  const info = detect(overrides);
  if (!info.available) return { ok: false, text: fallbackSummary(report), model: '', reason: info.reason };
  const prompt = [
    'Ringkas laporan agent berikut dalam Bahasa Indonesia, maksimal 4 baris, tanpa markdown, tanpa mengarang.',
    'Fokus pada status, penyebab, tindakan, dan langkah berikutnya.',
    '',
    `Fitur: ${report.feature}`,
    `Status: ${report.status}`,
    `Ringkasan: ${report.summary}`,
    report.error ? `Error: ${report.error}` : '',
    report.actions?.length ? `Aksi: ${report.actions.join('; ')}` : '',
  ].filter(Boolean).join('\n');
  const result = await generate(prompt, overrides);
  if (!result.ok || !result.text) return { ok: false, text: fallbackSummary(report), model: info.modelName, reason: result.error };
  return { ok: true, text: result.text, model: result.model };
}

async function chooseAction(context, options = [], overrides = {}) {
  const info = detect(overrides);
  if (!info.available || !options.length) return { ok: false, choice: null, reason: info.reason || 'tidak ada opsi' };
  const prompt = [
    'Pilih satu aksi dari daftar. Jawab hanya JSON {"choice":"id"} tanpa teks lain.',
    `Konteks: ${String(context || '').slice(0, 2000)}`,
    `Opsi: ${JSON.stringify(options.map((item) => ({ id: item.id, label: item.label })))}`,
  ].join('\n');
  const result = await generate(prompt, overrides);
  if (!result.ok) return { ok: false, choice: null, reason: result.error };
  try {
    const parsed = JSON.parse(result.text.match(/\{[\s\S]*\}/)?.[0] || '{}');
    const choice = options.find((item) => item.id === parsed.choice);
    return choice ? { ok: true, choice, model: result.model } : { ok: false, choice: null, reason: 'pilihan tidak valid' };
  } catch {
    return { ok: false, choice: null, reason: 'output model bukan JSON' };
  }
}

module.exports = { detect, generate, summarizeReport, chooseAction, fallbackSummary, config };
