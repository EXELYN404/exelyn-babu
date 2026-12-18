'use strict';

const crypto = require('crypto');
const { state } = require('./config');

const PASSWORD_TARGET = /(password|passwd|passcode|\bpin\b|one[- ]time|otp|secret|private[- ]key|recovery code)/i;
const CREDENTIAL_TEXT = /(?:password|passwd|passcode|\bpin\b|otp|kode verifikasi|recovery code)\s*[:=]/i;
const SEND_TEXT = /^(?:send|kirim|submit|post|publish|balas|reply)\b/i;
const FINANCIAL_TEXT = /(?:transfer|bayar|pembayaran|checkout|purchase|beli|order|top ?up|withdraw|tarik dana|deposit)/i;
const DESTRUCTIVE_TEXT = /(?:rm\s+-rf|drop\s+table|truncate\s+table|format\s+[a-z]:|del\s+\/[sfq]|shutdown|factory reset)/i;
const DELETE_TEXT = /(?:delete|hapus|remove|trash|uninstall|hapus permanen)/i;

const CONFIRM_CATEGORIES = new Set(['message', 'email', 'delete', 'financial', 'credentials', 'system', 'share']);
const INTENT_CATEGORY = { send: 'message', email: 'email', delete: 'delete', financial: 'financial', credentials: 'credentials', share: 'share' };
const GOAL_SEND = /\b(?:kirim|send|balas|reply|submit|post|publish)\b/i;
const GOAL_DELETE = /\b(?:hapus|delete|remove|trash|uninstall)\b/i;
const GOAL_CREDENTIALS = /(?:password|passwd|passcode|\bpin\b|otp|kode verifikasi|recovery code|kredensial|login|sign in)/i;

const pending = new Map();

function now() {
  return Date.now();
}

function prune() {
  for (const [id, record] of pending) {
    if (record.expiresAt <= now()) pending.delete(id);
  }
}

function targetLabel(context = {}) {
  const target = context.target || {};
  return [target.app, target.title, target.url].filter(Boolean).join(' · ').slice(0, 160);
}

function classify(action = {}, context = {}) {
  const kind = String(action.kind || '').toLowerCase();
  const text = String(action.text || context.text || '');
  const label = `${targetLabel(context)} ${text}`.trim();
  const secure = Boolean(context.secureField) || PASSWORD_TARGET.test(label);

  const intent = String(action.intent || '').toLowerCase();
  if (INTENT_CATEGORY[intent]) {
    const category = INTENT_CATEGORY[intent];
    return { decision: 'confirm', category, reason: 'Aksi berisiko tinggi dan butuh persetujuan.' };
  }
  if (secure && ['read', 'observe', 'type', 'click'].includes(kind)) {
    return { decision: 'block', category: 'credentials', reason: 'Kolom kata sandi tidak boleh dibaca atau diisi otomatis.' };
  }
  if (CREDENTIAL_TEXT.test(text) || (PASSWORD_TARGET.test(label) && (kind === 'type' || kind === 'press'))) {
    return { decision: 'confirm', category: 'credentials', reason: 'Aksi menyentuh kredensial dan butuh persetujuan.' };
  }
  const pressKeys = (action.keys || []).join('+');
  if (DESTRUCTIVE_TEXT.test(text) || (kind === 'press' && /^(delete|backspace|shift\+delete)$/i.test(pressKeys) && DELETE_TEXT.test(label))) {
    return { decision: 'confirm', category: 'delete', reason: 'Aksi menghapus data dan butuh persetujuan.' };
  }
  if (FINANCIAL_TEXT.test(label) || (kind === 'type' && FINANCIAL_TEXT.test(text))) {
    return { decision: 'confirm', category: 'financial', reason: 'Transaksi finansial butuh persetujuan.' };
  }
  if (kind === 'send' || SEND_TEXT.test(text) || (kind === 'press' && /enter|return/i.test((action.keys || []).join('+')) && SEND_TEXT.test(String(context.composer || '')))) {
    const category = /mail|email|gmail|outlook/i.test(label) ? 'email' : 'message';
    return { decision: 'confirm', category, reason: 'Mengirim pesan atau email butuh persetujuan.' };
  }
  if (DELETE_TEXT.test(label) && ['click', 'press', 'type', 'open'].includes(kind)) {
    return { decision: 'confirm', category: 'delete', reason: 'Aksi berpotensi menghapus data dan butuh persetujuan.' };
  }
  if (kind === 'shell' || kind === 'exec') {
    return { decision: 'confirm', category: 'system', reason: 'Perintah sistem butuh persetujuan.' };
  }
  if (kind === 'share' || kind === 'upload') {
    return { decision: 'confirm', category: 'share', reason: 'Membagikan data keluar butuh persetujuan.' };
  }
  const goal = String(context.goal || '');
  if (goal && ['click', 'double_click', 'press', 'type', 'send', 'share', 'shell'].includes(kind)) {
    if (GOAL_SEND.test(goal)) {
      const category = /mail|email|gmail|outlook/i.test(goal) ? 'email' : 'message';
      return { decision: 'confirm', category, reason: 'Mengirim pesan atau email butuh persetujuan.' };
    }
    if (GOAL_DELETE.test(goal)) return { decision: 'confirm', category: 'delete', reason: 'Aksi menghapus data butuh persetujuan.' };
    if (FINANCIAL_TEXT.test(goal)) return { decision: 'confirm', category: 'financial', reason: 'Transaksi finansial butuh persetujuan.' };
    if (GOAL_CREDENTIALS.test(goal)) return { decision: 'confirm', category: 'credentials', reason: 'Aksi menyentuh kredensial dan butuh persetujuan.' };
  }
  return { decision: 'allow', category: 'safe', reason: '' };
}

function gate(action, context = {}) {
  if (context.confirmed) return { decision: 'allow', category: 'confirmed', reason: '', allowed: true };
  const verdict = classify(action, context);
  if (verdict.decision !== 'confirm') return { ...verdict, allowed: verdict.decision === 'allow' };
  prune();
  const id = crypto.randomBytes(9).toString('hex');
  pending.set(id, {
    id,
    action,
    context: { ...context, secureField: false },
    category: verdict.category,
    reason: verdict.reason,
    createdAt: now(),
    expiresAt: now() + state.confirmTtlMs,
  });
  return { ...verdict, allowed: false, confirmationId: id, expiresAt: now() + state.confirmTtlMs };
}

function approve(id) {
  prune();
  const record = pending.get(id);
  if (!record) return { ok: false, error: 'Konfirmasi tidak ditemukan atau kedaluwarsa.' };
  pending.delete(id);
  return { ok: true, action: record.action, context: record.context, category: record.category };
}

function reject(id) {
  prune();
  const record = pending.get(id);
  if (!record) return { ok: false, error: 'Konfirmasi tidak ditemukan atau kedaluwarsa.' };
  pending.delete(id);
  return { ok: true, action: record.action, category: record.category };
}

function listPending() {
  prune();
  return [...pending.values()].map((record) => ({
    id: record.id,
    category: record.category,
    reason: record.reason,
    action: record.action,
    expiresAt: record.expiresAt,
  }));
}

function clear() {
  pending.clear();
}

module.exports = {
  gate,
  approve,
  reject,
  classify,
  listPending,
  clear,
  isConfirmCategory: (category) => CONFIRM_CATEGORIES.has(category),
};
