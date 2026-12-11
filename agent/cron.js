'use strict';

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

function value(token, names) {
  const key = String(token || '').toLowerCase();
  return names && names[key] !== undefined ? names[key] : Number(token);
}

function expandField(raw, min, max, names) {
  const values = new Set();
  for (const part of String(raw || '').split(',')) {
    const piece = part.trim().toLowerCase();
    if (!piece) continue;
    const stepMatch = piece.match(/^(.+?)\/(\d+)$/);
    const step = stepMatch ? Math.max(1, Number(stepMatch[2])) : 1;
    const base = stepMatch ? stepMatch[1] : piece;
    let start;
    let end;
    if (base === '*') {
      start = min;
      end = max;
    } else if (base.includes('-')) {
      const [a, b] = base.split('-');
      start = value(a, names);
      end = value(b, names);
    } else {
      start = value(base, names);
      end = start;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < min || end > max || start > end) {
      throw new Error(`Nilai cron tidak valid: ${part}`);
    }
    for (let current = start; current <= end; current += step) values.add(current);
  }
  if (!values.size) throw new Error(`Field cron kosong: ${raw}`);
  return values;
}

function parse(expression) {
  const parts = String(expression || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 5 && parts.length !== 6) {
    throw new Error('Cron harus 5 atau 6 field: menit jam tanggal bulan hari [detik].');
  }
  const offset = parts.length === 6 ? 1 : 0;
  return {
    raw: parts.join(' '),
    second: parts.length === 6 ? expandField(parts[0], 0, 59) : new Set([0]),
    minute: expandField(parts[offset], 0, 59),
    hour: expandField(parts[offset + 1], 0, 23),
    day: expandField(parts[offset + 2], 1, 31),
    month: expandField(parts[offset + 3], 1, 12, MONTHS),
    weekday: expandField(parts[offset + 4], 0, 6, DAYS),
    dayWildcard: parts[offset + 2] === '*',
    weekdayWildcard: parts[offset + 4] === '*',
  };
}

function zonedParts(date, timeZone) {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'UTC',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    weekday: 'short',
  });
  const parts = Object.fromEntries(format.formatToParts(date).filter((item) => item.type !== 'literal').map((item) => [item.type, item.value]));
  const weekday = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday];
  return {
    second: Number(parts.second),
    minute: Number(parts.minute),
    hour: Number(parts.hour) % 24,
    day: Number(parts.day),
    month: Number(parts.month),
    weekday,
  };
}

function matches(expression, date = new Date(), timeZone = 'UTC') {
  const spec = typeof expression === 'string' ? parse(expression) : expression;
  const p = zonedParts(date, timeZone);
  if (!spec.second.has(p.second) || !spec.minute.has(p.minute) || !spec.hour.has(p.hour) || !spec.month.has(p.month)) return false;
  const dayOk = spec.day.has(p.day);
  const weekdayOk = spec.weekday.has(p.weekday);
  if (!spec.dayWildcard && !spec.weekdayWildcard) return dayOk || weekdayOk;
  if (!spec.dayWildcard) return dayOk;
  if (!spec.weekdayWildcard) return weekdayOk;
  return true;
}

function next(expression, from = new Date(), timeZone = 'UTC', options = {}) {
  const spec = typeof expression === 'string' ? parse(expression) : expression;
  const limitMs = Math.max(60000, Number(options.limitMs) || 366 * 24 * 60 * 60 * 1000);
  const stepMs = spec.raw.split(/\s+/).length === 6 ? 1000 : 60000;
  let cursor = new Date(Math.floor(from.getTime() / stepMs) * stepMs + stepMs);
  const end = from.getTime() + limitMs;
  while (cursor.getTime() <= end) {
    if (matches(spec, cursor, timeZone)) return cursor;
    cursor = new Date(cursor.getTime() + stepMs);
  }
  return null;
}

function describe(expression) {
  const spec = parse(expression);
  const list = (set) => [...set].sort((a, b) => a - b).join(',');
  return `menit ${list(spec.minute)} · jam ${list(spec.hour)} · tanggal ${list(spec.day)} · bulan ${list(spec.month)} · hari ${list(spec.weekday)}`;
}

module.exports = { parse, matches, next, describe, zonedParts };
