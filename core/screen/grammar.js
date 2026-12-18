'use strict';

// Instant local command grammar. These commands never call a model, so the
// common "scroll / tab / zoom / open" loop stays in the millisecond range.
const RULES = [
  { name: 'stop', re: /^(?:stop|berhenti|halt|emergency stop|darurat)\b/i, build: () => ({ kind: 'stop' }) },
  { name: 'scroll', re: /^(?:scroll|gulir)\s+(up|down|atas|bawah)(?:\s+(\d{1,3}))?$/i, build: (m) => ({ kind: 'scroll', direction: /up|atas/i.test(m[1]) ? 'up' : 'down', amount: Math.min(50, Math.max(1, Number(m[2]) || 3)) }) },
  { name: 'scroll-top', re: /^(?:scroll|gulir)\s+(?:to\s+)?(?:top|atas)$/i, build: () => ({ kind: 'scroll', direction: 'up', amount: 50 }) },
  { name: 'scroll-bottom', re: /^(?:scroll|gulir)\s+(?:to\s+)?(?:bottom|bawah)$/i, build: () => ({ kind: 'scroll', direction: 'down', amount: 50 }) },
  { name: 'next-tab', re: /^(?:next|berikutnya)\s+(?:tab|tabnya)$/i, build: () => ({ kind: 'press', keys: ['ctrl', 'tab'] }) },
  { name: 'previous-tab', re: /^(?:previous|prev|sebelumnya)\s+(?:tab|tabnya)$/i, build: () => ({ kind: 'press', keys: ['ctrl', 'shift', 'tab'] }) },
  { name: 'new-tab', re: /^(?:new|baru)\s+(?:tab|tabnya)$/i, build: () => ({ kind: 'press', keys: ['ctrl', 't'] }) },
  { name: 'close-tab', re: /^(?:close|tutup)\s+(?:tab|tabnya)$/i, build: () => ({ kind: 'press', keys: ['ctrl', 'w'] }) },
  { name: 'zoom-in', re: /^(?:zoom|perbesar)\s*(?:in|\+|masuk)?$/i, build: () => ({ kind: 'press', keys: ['ctrl', '+'] }) },
  { name: 'zoom-out', re: /^(?:zoom|perkecil)\s*(?:out|-|keluar)?$/i, build: () => ({ kind: 'press', keys: ['ctrl', '-'] }) },
  { name: 'zoom-reset', re: /^(?:zoom|perbesar)\s*(?:reset|100|normal)$/i, build: () => ({ kind: 'press', keys: ['ctrl', '0'] }) },
  { name: 'mode', re: /^(?:mode|set mode)\s+(background|drive|guide|dry-run|dryrun)$/i, build: (m) => ({ kind: 'mode', mode: /dryrun/i.test(m[1]) ? 'dry-run' : m[1].toLowerCase() }) },
  { name: 'play-youtube', re: /^(?:tolong\s+)?(?:buka\s+youtube(?:\s+(?:buat|untuk|dan|lalu))?\s+)?(?:putar|play|mainkan)\s+(?:lagu\s+)?(.+?)(?:\s+di\s+youtube)?$/i, build: (m) => ({ kind: 'open', target: `https://www.youtube.com/results?search_query=${encodeURIComponent(m[1].trim())}` }) },
  { name: 'youtube-search', re: /^(?:tolong\s+)?(?:buka\s+)?youtube(?:\s+(?:buat|untuk|dan|lalu))?\s+(?:cari|search)\s+(?:lagu\s+)?(.+)$/i, build: (m) => ({ kind: 'open', target: `https://www.youtube.com/results?search_query=${encodeURIComponent(m[1].trim())}` }) },
  { name: 'search', re: /^(?:tolong\s+)?(?:cari(?:in|kan)?|search|telusuri|siapkan\s+pencarian(?:\s+untuk)?)\s+(.+?)(?:\s+di\s+browser)?$/i, build: (m) => ({ kind: 'open', target: `https://www.google.com/search?q=${encodeURIComponent(m[1].trim())}` }) },
  { name: 'open', re: /^(?:open|buka)\s+(.+)$/i, build: (m) => { const target = m[1].trim(); return { kind: 'open', target: APP_URLS[target.toLowerCase()] || target }; } },
  { name: 'press', re: /^(?:press|tekan)\s+(.+)$/i, build: (m) => ({ kind: 'press', keys: m[1].trim().split(/[\s+]+/).filter(Boolean) }) },
  { name: 'type', re: /^(?:type|ketik)\s+(.+)$/i, build: (m) => ({ kind: 'type', text: m[1] }) },
  { name: 'click', re: /^(?:click|klik)\s+(\d{1,5})\s*[, ]\s*(\d{1,5})$/i, build: (m) => ({ kind: 'click', x: Number(m[1]), y: Number(m[2]) }) },
  { name: 'double-click', re: /^(?:double|dobel)\s*(?:click|klik)\s+(\d{1,5})\s*[, ]\s*(\d{1,5})$/i, build: (m) => ({ kind: 'double_click', x: Number(m[1]), y: Number(m[2]) }) },
  { name: 'right-click', re: /^(?:right|kanan)\s*(?:click|klik)\s+(\d{1,5})\s*[, ]\s*(\d{1,5})$/i, build: (m) => ({ kind: 'right_click', x: Number(m[1]), y: Number(m[2]) }) },
  { name: 'focus', re: /^(?:focus|fokus)\s+(.+)$/i, build: (m) => ({ kind: 'focus', target: m[1].trim() }) },
];

const APP_URLS = {
  youtube: 'https://www.youtube.com',
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  maps: 'https://maps.google.com',
};

const RESERVED = new Set(['', 'stop', 'berhenti', 'halt', 'emergency stop', 'darurat']);
const OPEN_CONJUNCTION = /\b(?:lalu|dan|buat|untuk|play|putar|mainkan|cari|search)\b/i;

function parse(input) {
  const text = String(input || '').trim();
  if (!text) return { matched: false };
  const single = text.replace(/\s+/g, ' ');
  for (const rule of RULES) {
    const match = single.match(rule.re);
    if (!match) continue;
    const action = rule.build(match);
    if (action.kind === 'type' && RESERVED.has(String(action.text || '').trim().toLowerCase())) continue;
    if (rule.name === 'open' && !/^(?:https?:\/\/|www\.|[a-z0-9-]+\.[a-z]{2,})/i.test(action.target) && OPEN_CONJUNCTION.test(action.target)) continue;
    return { matched: true, rule: rule.name, action, text: single };
  }
  return { matched: false };
}

function suggest(text) {
  const prefix = String(text || '').trim().toLowerCase();
  if (!prefix) return [];
  return RULES.map((rule) => rule.name).filter((name) => name.startsWith(prefix)).slice(0, 5);
}

module.exports = { parse, suggest, rules: RULES.map((rule) => rule.name) };
