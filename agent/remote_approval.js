'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = process.env.EXELYN_APPROVALS_DIR
  ? path.resolve(process.env.EXELYN_APPROVALS_DIR)
  : path.join(ROOT, 'memory', 'approvals');

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}

function fileFor(id) {
  if (!/^[A-Za-z0-9_.-]+$/.test(String(id || ''))) throw new Error('Approval id tidak valid.');
  return path.join(DIR, `${id}.json`);
}

function read(id) {
  try {
    return JSON.parse(fs.readFileSync(fileFor(id), 'utf8'));
  } catch {
    return null;
  }
}

function write(record) {
  ensure();
  fs.writeFileSync(fileFor(record.id), JSON.stringify(record, null, 2));
  return record;
}

function register(request = {}, options = {}) {
  ensure();
  const id = `approval-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const record = {
    id,
    tool: request.tool || 'tool',
    args: request.args || {},
    risk: request.risk || 'write',
    description: request.description || 'Tool ini butuh persetujuan.',
    status: 'pending',
    createdAt: new Date().toISOString(),
    channel: options.channel || 'telegram',
  };
  write(record);
  const timeoutMs = Math.max(1000, Number(options.timeoutMs || process.env.EXELYN_APPROVAL_TIMEOUT_MS) || 600000);
  const promise = new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const current = read(id);
      if (current && current.status !== 'pending') {
        clearInterval(timer);
        resolve({
          approved: current.status === 'approved',
          always: Boolean(current.always),
          id,
          by: current.by || 'remote',
          reason: current.reason || '',
        });
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        clearInterval(timer);
        const expired = { ...record, status: 'denied', reason: 'Approval timeout', resolvedAt: new Date().toISOString() };
        write(expired);
        resolve({ approved: false, id, reason: 'Approval timeout' });
      }
    }, 400);
  });
  promise.id = id;
  return promise;
}

function resolve(id, decision, options = {}) {
  const record = read(id);
  if (!record) return { ok: false, error: 'Approval tidak ditemukan.' };
  if (record.status !== 'pending') return { ok: false, error: `Approval sudah ${record.status}.` };
  const approved = decision === true || /^(approve|approved|yes|allow|always)$/i.test(String(decision));
  const updated = write({
    ...record,
    status: approved ? 'approved' : 'denied',
    always: Boolean(options.always),
    by: options.by || 'remote',
    reason: options.reason || '',
    resolvedAt: new Date().toISOString(),
  });
  return { ok: true, approval: updated };
}

function pending() {
  ensure();
  return fs.readdirSync(DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => read(name.replace(/\.json$/, '')))
    .filter((item) => item && item.status === 'pending')
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

function format(record) {
  return [
    `Approval ${record.id}`,
    `${record.tool} · ${record.risk}`,
    record.description,
    `args: ${JSON.stringify(record.args || {}).slice(0, 500)}`,
    record.status && record.status !== 'pending' ? `status: ${record.status}${record.by ? ` by ${record.by}` : ''}` : '',
  ].filter(Boolean).join('\n');
}

function enabled() {
  const value = String(process.env.EXELYN_REMOTE_APPROVAL || '').toLowerCase();
  if (value === '0' || value === 'false' || value === 'off') return false;
  if (value === '1' || value === 'true' || value === 'on') return true;
  return Boolean(process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_CHAT_ID || process.env.TERMUX_VERSION || process.env.EXELYN_TERMUX);
}

module.exports = { DIR, register, resolve, pending, read, format, enabled };
