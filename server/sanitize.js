'use strict';

// Models occasionally paste their scratchpad into the message body instead of
// the reasoning channel. Trim that preamble before it reaches the transcript.
const MARKER = /(here'?s (a |my )?(thinking|thought) process|thinking process|analy[sz]e (the )?user (input|request)|identify the relevant tool|let me (think|analy[sz]e|check|look)|the user (says|is asking|wants)|according to the (system|previous)|i need to (call|use|check|see)|i should (call|use)|wait,)/i;

const NOISE_LINE = /^(?:\s*(?:[-*•]|\d+\.)\s*)?(?:\*\*)?(?:analy[sz]e|check|identify|determine|consider|note|step \d|let me|i need|i should|the user|according to|here'?s|wait|okay|so,|hmm)/i;

function stripTags(text) {
  return text
    .replace(/<(reasoning|thinking|analysis|scratchpad)>[\s\S]*?<\/\1>/gi, '')
    .replace(/^\s*```(?:thinking|reasoning)[\s\S]*?```\s*/i, '');
}

function looksLikeScratchpad(line) {
  return MARKER.test(line) || NOISE_LINE.test(line);
}

function stripReasoning(input) {
  const text = typeof input === 'string' ? stripTags(input) : '';
  if (!text.trim()) return '';

  const paragraphs = text.split(/\n{2,}/);
  if (paragraphs.length === 1) {
    const lines = text.split('\n');
    const keep = lines.filter((line) => line.trim() && !looksLikeScratchpad(line));
    const dropped = lines.length - keep.length;
    // only trust the filter when it removed a minority of the text
    if (dropped > 0 && keep.join('\n').trim().length > text.trim().length * 0.25) return keep.join('\n').trim();
    return text.trim();
  }

  const head = paragraphs[0];
  if (!MARKER.test(head)) return text.trim();

  let start = paragraphs.length - 1;
  while (start > 0 && looksLikeScratchpad(paragraphs[start].split('\n')[0])) start -= 1;
  const tail = paragraphs.slice(start).join('\n\n').trim();
  if (tail.length >= 40 && !MARKER.test(tail.split('\n')[0])) return tail;
  return text.trim();
}

function friendlyError(message) {
  const raw = String(message || '').trim();
  if (!raw) return '';
  if (/401|403|invalid api key|unauthorized|incorrect api key|authentication/i.test(raw)) {
    return 'API key provider ditolak (401/403). Buka Pengaturan, periksa kembali key-nya.';
  }
  if (/api[_ ]?key (is )?(missing|not set)|no api key|NVIDIA_API_KEY/i.test(raw)) {
    return 'API key provider belum diisi. Buka Pengaturan lalu simpan key terlebih dahulu.';
  }
  if (/ENOTFOUND|ECONNREFUSED|fetch failed|network/i.test(raw)) {
    return 'Tidak bisa menghubungi provider AI (jaringan). Periksa koneksi lalu coba lagi.';
  }
  if (/429|rate limit/i.test(raw)) return 'Provider AI sedang membatasi permintaan (429). Tunggu sebentar lalu coba lagi.';
  return raw;
}

module.exports = { stripReasoning, friendlyError };
