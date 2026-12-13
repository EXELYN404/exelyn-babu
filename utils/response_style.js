'use strict';

const REPLACEMENTS = [
  // Identitas
  { from: /asisten virtual/gi, to: 'Exelyn Agent' },
  { from: /asisten AI/gi, to: 'Exelyn Agent' },
  { from: /AI assistant/gi, to: 'Exelyn Agent' },
  { from: /Bagaimana (gue|aku) bisa membantu lo hari ini\??/gi, to: '' },
  { from: /Ada yang bisa gue bantu hari ini\??/gi, to: '' },
  // Formal → santai
  { from: /\bAnda\b/g, to: 'lo' },
  { from: /\bsaya\b/gi, to: 'gue' },
  { from: /\bkamu\b/g, to: 'lo' },
  {
    from: /berdasarkan data (yang tersedia|di atas)/gi,
    to: 'dari yang gue cek',
  },
  { from: /berdasarkan (hasil )?pencarian/gi, to: 'dari yang gue cari' },
  { from: /poin penting\s*:?/gi, to: 'yang penting:' },
  { from: /kesimpulan\s*:?/gi, to: 'intinya' },
];

function stripMarkdown(text) {
  return text
    .replace(/^#{1,4}\s+.+$/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/`(.+?)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripBullets(text) {
  return text
    .replace(/^\d+\.\s+/gm, '')
    .replace(/^[-*•]\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function protectCodeFences(text) {
  const blocks = [];
  const replaced = String(text).replace(/```[\s\S]*?```/g, (block) => {
    blocks.push(block);
    return `\u0000CODE${blocks.length - 1}\u0000`;
  });
  return { replaced, blocks };
}

function restoreCodeFences(text, blocks) {
  return String(text).replace(/\u0000CODE(\d+)\u0000/g, (_, index) => blocks[Number(index)]);
}

function makeCasual(text) {
  if (!text) return text;
  const { replaced, blocks } = protectCodeFences(text);
  let result = stripMarkdown(replaced);
  result = stripBullets(result);
  for (const { from, to } of REPLACEMENTS) {
    result = result.replace(from, to);
  }
  return restoreCodeFences(result, blocks).trim();
}

function isKaku(text) {
  const signals = [
    /^#{1,4}\s/m,
    /\bpoin penting\b/i,
    /\bkesimpulan\s*:/i,
    /\bbutuh klarifikasi\b/i,
    /\bberdasarkan data\b/i,
  ];
  return signals.some((r) => r.test(text));
}

module.exports = { makeCasual, stripMarkdown, isKaku };
