'use strict';

const path = require('path');

const SUPPRESS = [
  { id: 'self', test: (e) => /exelyn/i.test(`${e.app || ''} ${e.title || ''}`), reason: 'notifikasi dari EXELYN sendiri' },
  { id: 'media', test: (e) => /(spotify|youtube music|media player|pemutar musik|now playing)/i.test(`${e.app || ''} ${e.title || ''}`), reason: 'kontrol media' },
  { id: 'otp', test: (e) => /\b(otp|kode verifikasi|verification code|2fa|one[- ]time password)\b/i.test(`${e.title || ''} ${e.body || ''}`), reason: 'kode sensitif tidak boleh dikirim ke model' },
  { id: 'promo', test: (e) => /\b(promo|diskon|flash sale|unsubscribe|newsletter)\b/i.test(`${e.title || ''} ${e.body || ''}`) && !/\b(tagihan|invoice|jatuh tempo|deadline)\b/i.test(`${e.title || ''} ${e.body || ''}`), reason: 'promosi' },
  { id: 'os-update', test: (e) => /\b(update tersedia|system update|pembaruan sistem)\b/i.test(`${e.title || ''} ${e.body || ''}`), reason: 'pembaruan sistem rutin' },
];

const RULES = [
  { id: 'build-fail', weight: 5, zone: 'GREEN', urgency: 'MEDIUM', test: (e) => /\b(build|compile|test|ci|lint)\b.*\b(gagal|failed|failure|error|merah)\b/i.test(text(e)) },
  { id: 'deploy', weight: 5, zone: 'GREEN', urgency: 'HIGH', test: (e) => /\b(deploy|rilis|release|production|prod)\b/i.test(text(e)) },
  { id: 'error', weight: 3, zone: 'GREEN', urgency: 'MEDIUM', test: (e) => /\b(error|exception|traceback|crash|fatal)\b/i.test(text(e)) },
  { id: 'security', weight: 6, zone: 'RED', urgency: 'HIGH', test: (e) => /\b(security alert|breach|kebocoran|unauthorized|mencurigakan|login baru)\b/i.test(text(e)) },
  { id: 'deadline', weight: 4, zone: 'YELLOW', urgency: 'HIGH', test: (e) => /\b(deadline|jatuh tempo|tagihan|invoice|kontrak|meeting|rapat|interview)\b/i.test(text(e)) },
  { id: 'boss', weight: 3, zone: 'YELLOW', urgency: 'MEDIUM', test: (e) => /\b(bos|manager|klien|client|atasan|hrd)\b/i.test(text(e)) },
  { id: 'todo', weight: 2, zone: 'GREEN', urgency: 'LOW', test: (e) => /\b(todo|tugas|reminder|pengingat|jadwal)\b/i.test(text(e)) },
  { id: 'code-change', weight: 2, zone: 'GREEN', urgency: 'LOW', test: (e) => e.type === 'file' && /\.(js|ts|tsx|jsx|py|go|rs|java|rb|php|css|html|json|md|sh)$/i.test(pathText(e)) },
  { id: 'log-change', weight: 2, zone: 'GREEN', urgency: 'LOW', test: (e) => e.type === 'file' && /\.(log|txt)$/i.test(pathText(e)) },
  { id: 'schedule', weight: 3, zone: 'GREEN', urgency: 'LOW', test: (e) => e.type === 'schedule' },
  { id: 'clipboard', weight: 1, zone: 'GREEN', urgency: 'LOW', test: (e) => e.type === 'clipboard' && String(e.text || '').length > 40 },
  { id: 'chat', weight: 4, zone: 'GREEN', urgency: 'MEDIUM', test: (e) => e.type === 'chat' && String(e.text || '').trim().length > 0 },
  { id: 'message', weight: 3, zone: 'GREEN', urgency: 'MEDIUM', test: (e) => e.type === 'notification' && /whatsapp|telegram|signal|slack|teams|messenger|line|sms/i.test(e.app || '') && String(e.body || e.text || '').trim().length > 0 },
];

function text(event) {
  return `${event.title || ''} ${event.body || ''} ${event.label || ''} ${event.app || ''}`;
}

function pathText(event) {
  return `${event.path || ''}`;
}

function isIgnoredPath(file) {
  const normalized = String(file || '').replace(/\\/g, '/');
  return /(^|\/)(node_modules|\.git|\.cache|dist|build|coverage|\.openhands|memory|logs|snapshots|\.exelyn|\.agents\/ambient_state)(\/|$)/.test(normalized)
    || /\.(tmp|swp|lock|token)$/i.test(normalized);
}

function evaluate(event, options = {}) {
  const threshold = Number.isFinite(options.threshold) ? options.threshold : 3;
  const source = { type: event.type || 'system', app: event.app || '', title: event.title || '', body: event.body || '', path: event.path || '', action: event.action || '', label: event.label || '', text: event.text || '' };

  if (source.type === 'file' && isIgnoredPath(source.path)) {
    return { pass: false, score: 0, zone: 'GREEN', urgency: 'LOW', rule: 'ignored-path', reason: 'path diabaikan', suppressed: true };
  }

  for (const rule of SUPPRESS) {
    if (rule.test(source)) {
      return { pass: false, score: 0, zone: 'GREEN', urgency: 'LOW', rule: rule.id, reason: rule.reason, suppressed: true };
    }
  }

  let score = 0;
  let zone = 'GREEN';
  let urgency = 'LOW';
  const hits = [];
  for (const rule of RULES) {
    if (!rule.test(source)) continue;
    score += rule.weight;
    hits.push(rule.id);
    if (rule.zone === 'RED' || (rule.zone === 'YELLOW' && zone !== 'RED')) zone = rule.zone;
    if (rule.urgency === 'HIGH' || (rule.urgency === 'MEDIUM' && urgency === 'LOW')) urgency = rule.urgency;
  }

  if (source.type === 'notification' && !hits.length) {
    return { pass: false, score: 0, zone: 'GREEN', urgency: 'LOW', rule: 'unmatched', reason: 'tidak cocok aturan lokal', suppressed: true, hits };
  }

  const pass = score >= threshold;
  return {
    pass,
    score,
    zone,
    urgency,
    hits,
    rule: hits[0] || 'none',
    reason: pass ? `cocok: ${hits.join(', ')}` : 'skor di bawah ambang',
    suppressed: false,
  };
}

function relative(file) {
  return path.relative(process.cwd(), file).replace(/\\/g, '/');
}

module.exports = { evaluate, rules: RULES, suppress: SUPPRESS, isIgnoredPath, relative };
