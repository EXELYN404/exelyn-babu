'use strict';

const crypto = require('crypto');
const { redactSecrets } = require('../../utils/redact');

const listeners = new Set();

function make(input = {}) {
  const status = String(input.status || 'success');
  return {
    id: input.id || `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    ts: input.ts || new Date().toISOString(),
    feature: input.feature || 'autonomy',
    status,
    summary: redactSecrets(String(input.summary || '')).slice(0, 1200),
    detail: redactSecrets(String(input.detail || '')).slice(0, 12000),
    actions: Array.isArray(input.actions) ? input.actions.slice(0, 20).map((item) => redactSecrets(String(item)).slice(0, 500)) : [],
    files: Array.isArray(input.files) ? input.files.slice(0, 50).map(String) : [],
    tests: input.tests && typeof input.tests === 'object' ? input.tests : null,
    error: input.error ? redactSecrets(String(input.error)).slice(0, 2000) : '',
    risk: input.risk || 'low',
    durationMs: Number(input.durationMs) || 0,
    jobId: input.jobId || '',
    model: input.model || '',
    notify: typeof input.notify === 'boolean' ? input.notify : undefined,
  };
}

function label(status) {
  if (status === 'failed') return 'GAGAL';
  if (status === 'blocked') return 'DIBLOKIR';
  if (status === 'skipped') return 'SKIP';
  if (status === 'running') return 'JALAN';
  return 'SUKSES';
}

function render(report, options = {}) {
  const max = Number(options.max) || 3500;
  const safe = report || {};
  const actions = Array.isArray(safe.actions) ? safe.actions : [];
  const files = Array.isArray(safe.files) ? safe.files : [];
  const lines = [
    `EXELYN BABU · ${label(safe.status)}`,
    `${safe.feature || 'autonomy'} · ${new Date(safe.ts || Date.now()).toLocaleString('id-ID')}`,
    '',
    safe.summary || '(tanpa ringkasan)',
  ];
  if (safe.detail) lines.push('', safe.detail);
  if (actions.length) lines.push('', 'Tindakan:', ...actions.map((item) => `- ${item}`));
  if (files.length) lines.push('', `File: ${files.slice(0, 12).join(', ')}${files.length > 12 ? ` (+${files.length - 12})` : ''}`);
  if (safe.tests && typeof safe.tests === 'object') {
    const parts = Object.entries(safe.tests).map(([key, value]) => `${key}=${value}`);
    if (parts.length) lines.push('', `Test: ${parts.join(' · ')}`);
  }
  if (safe.error) lines.push('', `Error: ${safe.error}`);
  if (safe.model) lines.push('', `Model: ${safe.model}`);
  const text = redactSecrets(lines.join('\n')).trim();
  return text.length > max ? `${text.slice(0, max - 20)}\n… (dipotong)` : text;
}

function shouldNotify(report) {
  if (!report) return false;
  if (report.notify === false) return false;
  if (report.notify === true) return true;
  if (report.status === 'failed' || report.status === 'blocked') return true;
  if (Array.isArray(report.actions) && report.actions.length) return true;
  if (Array.isArray(report.files) && report.files.length) return true;
  return false;
}

function isNoise(report) {
  return Boolean(report && report.feature === 'autonomy' && report.status === 'success' && /^Autonomy aktif:/i.test(String(report.summary || '')));
}

function onReport(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(report) {
  for (const listener of listeners) {
    try {
      listener(report);
    } catch {}
  }
  return report;
}

module.exports = { make, render, shouldNotify, isNoise, onReport, emit, label };
