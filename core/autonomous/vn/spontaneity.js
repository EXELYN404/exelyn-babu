'use strict';

const { state } = require('../config');

const GREETING = /^(halo|hai|hi|hey|selamat (pagi|siang|sore|malam)|pagi|siang|sore|malam)\b/i;

function contextWeight(context = {}) {
  const text = `${context.title || ''} ${context.summary || ''} ${context.kind || ''}`;
  let weight = 0;
  if (GREETING.test(text)) weight += 0.12;
  if (/morning brief|ringkasan pagi|jadwal hari ini/i.test(text)) weight += 0.1;
  if (/\b(berhasil|sukses|selesai|done|passed|lulus|good news|kabar baik)\b/i.test(text)) weight += 0.08;
  if (context.urgency === 'HIGH') weight -= 0.18;
  if (context.zone === 'RED') weight -= 0.25;
  if (context.longForm) weight -= 0.12;
  return weight;
}

function decide(options = {}) {
  const awareness = options.awareness || {};
  const now = Date.now();
  const lastVnAt = Number(options.lastVnAt || 0);
  const cooldown = state.vnCooldownMs;
  const probability = Math.min(0.55, Math.max(0.05, state.vnProbability + contextWeight(options.context)));

  if (options.llmMode === 'TEXT') return { mode: 'TEXT', probability, reason: 'model memilih teks' };
  if (awareness.allowVoice === false) return { mode: 'TEXT', probability, reason: 'perangkat sedang senyap / DND / hemat daya' };
  if (options.urgency === 'HIGH') return { mode: 'TEXT', probability, reason: 'urgensi tinggi lebih jelas sebagai teks' };
  if (options.zone === 'RED') return { mode: 'TEXT', probability, reason: 'zona merah butuh teks yang jelas' };
  if (options.quiet && options.urgency !== 'HIGH') return { mode: 'TEXT', probability, reason: 'jam tenang' };
  if (lastVnAt && now - lastVnAt < cooldown) {
    const left = Math.ceil((cooldown - (now - lastVnAt)) / 60_000);
    return { mode: 'TEXT', probability, reason: `cooldown VN ${left} menit` };
  }
  const roll = typeof options.random === 'number' ? options.random : Math.random();
  if (options.force) return { mode: 'VOICE_NOTE', probability: 1, roll, reason: 'mode paksa (debug)' };
  if (options.llmMode === 'VOICE_NOTE' && roll < Math.min(0.95, probability + 0.15)) {
    return { mode: 'VOICE_NOTE', probability, roll, reason: 'model memilih VN dan penjaga konteks lolos' };
  }
  return roll < probability
    ? { mode: 'VOICE_NOTE', probability, roll, reason: 'probabilitas acak sadar konteks' }
    : { mode: 'TEXT', probability, roll, reason: 'roll teks' };
}

function sanitizeScript(text, maxWords = 60) {
  let value = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[*_#>|]/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const words = value.split(' ').filter(Boolean);
  if (words.length > maxWords) value = `${words.slice(0, maxWords).join(' ')}.`;
  return value;
}

module.exports = { decide, sanitizeScript, contextWeight, GREETING };
