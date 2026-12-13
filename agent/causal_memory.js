'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_CAUSAL_DIR ? path.resolve(process.env.EXELYN_CAUSAL_DIR) : path.join(ROOT, 'memory', 'causal');

function enabled() {
  return process.env.EXELYN_CAUSAL_MEMORY !== '0';
}

function workspaceKey(ctx = {}) {
  const root = path.resolve(ctx.workspace || ctx.project || process.cwd());
  return crypto.createHash('sha1').update(root).digest('hex').slice(0, 16);
}

function fileFor(ctx = {}) {
  return path.join(DIR, `${workspaceKey(ctx)}.jsonl`);
}

function read(ctx = {}) {
  try {
    return fs.readFileSync(fileFor(ctx), 'utf8').trim().split('\n').filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function append(node, ctx = {}) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.appendFileSync(fileFor(ctx), `${JSON.stringify(node)}\n`, 'utf8');
  return node;
}

function tokens(value) {
  return new Set(String(value || '').toLowerCase().replace(/[^a-z0-9_./-]+/g, ' ').split(/\s+/).filter((word) => word.length > 2));
}

function score(text, query) {
  const a = tokens(text);
  const b = tokens(query);
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const word of b) if (a.has(word)) hit += 1;
  return hit / Math.sqrt(a.size * b.size);
}

function record(kind, data = {}, ctx = {}) {
  if (!enabled()) return null;
  const text = String(data.text || data.summary || data.goal || data.output || '').slice(0, 4000);
  const node = {
    id: `cause-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    ts: new Date().toISOString(),
    kind: String(kind || 'observation'),
    text,
    files: Array.isArray(data.files) ? data.files.map(String).slice(0, 40) : [],
    symbols: Array.isArray(data.symbols) ? data.symbols.map(String).slice(0, 40) : [],
    links: Array.isArray(data.links) ? data.links.map(String).slice(0, 40) : [],
    confidence: Number.isFinite(Number(data.confidence)) ? Math.max(0, Math.min(1, Number(data.confidence))) : 0.7,
    sessionId: ctx.sessionId || data.sessionId || '',
    turnId: ctx.turnId || data.turnId || '',
    meta: data.meta && typeof data.meta === 'object' ? data.meta : {},
  };
  append(node, ctx);
  return node;
}

function query(text, options = {}) {
  const nodes = read(options.ctx || options);
  const invalidated = new Set();
  for (const node of nodes) {
    if (node.kind === 'invalidation') for (const id of node.links || []) invalidated.add(id);
  }
  const limit = Math.max(1, Math.min(50, Number(options.limit) || 10));
  return nodes
    .filter((node) => node.kind !== 'invalidation')
    .filter((node) => options.kind ? node.kind === options.kind : true)
    .filter((node) => options.file ? node.files.includes(String(options.file)) : true)
    .filter((node) => options.includeStale || !invalidated.has(node.id))
    .map((node) => ({ node, score: score(`${node.text} ${node.files.join(' ')} ${node.symbols.join(' ')}`, text) }))
    .filter((item) => item.score > 0 || !text)
    .sort((a, b) => b.score - a.score || String(b.node.ts).localeCompare(String(a.node.ts)))
    .slice(0, limit)
    .map((item) => ({ ...item.node, score: Number(item.score.toFixed(3)) }));
}

function impact(target, options = {}) {
  const file = String(target || '');
  const nodes = read(options.ctx || options).filter((node) => node.kind !== 'invalidation' && node.files.some((item) => item === file || item.endsWith(file) || file.endsWith(item)));
  return nodes.slice(-50).map((node) => ({ id: node.id, kind: node.kind, text: node.text.slice(0, 400), files: node.files, confidence: node.confidence, ts: node.ts }));
}

function invalidate(files, options = {}) {
  const targets = (Array.isArray(files) ? files : [files]).map(String).filter(Boolean);
  if (!targets.length) return null;
  const nodes = read(options.ctx || options).filter((node) => node.kind !== 'invalidation' && node.files.some((item) => targets.some((target) => item === target || item.endsWith(target) || target.endsWith(item))));
  if (!nodes.length) return null;
  return record('invalidation', {
    text: `Invalidated by changes to ${targets.join(', ')}`,
    links: nodes.map((node) => node.id),
    files: targets,
    confidence: 1,
  }, options.ctx || options);
}

function observeTool(tool, args, result, ctx = {}) {
  const name = String(tool || '');
  if (!/^(write_file|edit_file|apply_patch|multi_edit|insert_file|delete_file|move_file|copy_file|run_command|verify|test_run|web_audit|web_verify)$/.test(name)) return null;
  const pathValue = args?.path || args?.file || args?.to || '';
  const text = `${name}: ${pathValue || args?.command || ''} -> ${String(result || '').slice(0, 500)}`;
  const node = record(/^(write_|edit_|apply_|multi_|insert_|delete_|move_|copy_)/.test(name) ? 'action' : 'verification', {
    text,
    files: pathValue ? [String(pathValue)] : [],
    confidence: 0.8,
    meta: { tool: name },
  }, ctx);
  if (/^(write_|edit_|apply_|multi_|insert_|delete_|move_|copy_)/.test(name) && pathValue) invalidate([pathValue], { ctx });
  return node;
}

function observeTurn(input, result, ctx = {}) {
  const goal = record('goal', { text: String(input || ''), confidence: 0.9 }, ctx);
  if (result?.output) record('decision', {
    text: String(result.output),
    links: goal ? [goal.id] : [],
    confidence: result.success === false ? 0.4 : 0.8,
    meta: { success: result.success !== false },
  }, ctx);
  return goal;
}

function status(ctx = {}) {
  const nodes = read(ctx);
  const counts = {};
  for (const node of nodes) counts[node.kind] = (counts[node.kind] || 0) + 1;
  return { enabled: enabled(), file: fileFor(ctx), total: nodes.length, counts };
}

module.exports = { enabled, DIR, fileFor, read, record, query, impact, invalidate, observeTool, observeTurn, status, score };
