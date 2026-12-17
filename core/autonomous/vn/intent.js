'use strict';

const VOICE = /\b(vn|voice[\s-]*note|pesan\s+suara)\b/i;
const VOICE_SEND = /\b(?:kirim(?:kan)?|buat(?:kan)?|bikin(?:kan)?|minta)\s+voice\b/i;

function parse(text, now = new Date()) {
  const raw = String(text || '').trim();
  if (!VOICE.test(raw) && !VOICE_SEND.test(raw)) return { voice: false };
  const lower = raw.toLowerCase();
  let at = null;
  let matched = false;

  const inMinutes = lower.match(/dalam\s+(\d{1,3})\s*menit/);
  if (inMinutes) {
    at = new Date(now.getTime() + Number(inMinutes[1]) * 60_000);
    matched = true;
  }
  if (!at) {
    const clock = lower.match(/(?:jam|pukul)\s*(\d{1,2})(?:[:.](\d{2}))?/);
    if (clock) {
      const hour = Number(clock[1]);
      const minute = Number(clock[2] || 0);
      if (hour < 24 && minute < 60) {
        at = new Date(now);
        at.setHours(hour, minute, 0, 0);
        if (at <= now) at.setDate(at.getDate() + 1);
        matched = true;
      }
    }
  }
  if (!at) {
    const minuteOfHour = lower.match(/menit\s+ke-?\s*(\d{1,2})/);
    if (minuteOfHour) {
      const minute = Number(minuteOfHour[1]);
      if (minute < 60) {
        at = new Date(now);
        at.setMinutes(minute, 0, 0);
        if (at <= now) at.setHours(at.getHours() + 1);
        matched = true;
      }
    }
  }
  if (!at) {
    const bare = lower.match(/(?:^|\s)(\d{1,2})[:.](\d{2})(?:\s|$)/);
    if (bare) {
      const hour = Number(bare[1]);
      const minute = Number(bare[2]);
      if (hour < 24 && minute < 60) {
        at = new Date(now);
        at.setHours(hour, minute, 0, 0);
        if (at <= now) at.setDate(at.getDate() + 1);
        matched = true;
      }
    }
  }

  const body = raw
    .replace(/dalam\s+\d{1,3}\s*menit/ig, ' ')
    .replace(/(?:jam|pukul)\s*\d{1,2}(?:[:.]\d{2})?/ig, ' ')
    .replace(/menit\s+ke-?\s*\d{1,2}/ig, ' ')
    .replace(/(?:^|\s)\d{1,2}[:.]\d{2}(?=\s|$)/g, ' ')
    .replace(/\b(?:tolong|coba|kirim(?:kan)?|buat(?:kan)?|bikin(?:kan)?|nanti|nanti\s+ya|pada|sekarang|langsung|dong|ya|ke|vn|voice[\s-]*note|pesan\s+suara|voice)\b/ig, ' ')
    .replace(/[,.!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { voice: true, scheduled: matched, at, body, raw };
}

function formatAt(date) {
  return new Date(date).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

module.exports = { parse, formatAt, VOICE };
