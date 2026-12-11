'use strict';

// Text measurement and wrapping that understands ANSI escape sequences.
// The TUI draws with inline styling, so every layout calculation has to be
// based on visible columns rather than string length.

const ANSI_RE = /[\u001b\u009b][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

function stripAnsi(input) {
  if (!input) return '';
  return String(input).replace(ANSI_RE, '');
}

function isFullWidth(code) {
  return (
    code >= 0x1100 &&
    (code <= 0x115f ||
      code === 0x2329 ||
      code === 0x232a ||
      (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe19) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1f64f) ||
      (code >= 0x1f900 && code <= 0x1f9ff) ||
      (code >= 0x1f680 && code <= 0x1f6ff))
  );
}

function charWidth(char) {
  const code = char.codePointAt(0);
  if (code === 0) return 0;
  if (code < 32 || (code >= 0x7f && code < 0xa0)) return 0;
  if (code >= 0x300 && code <= 0x36f) return 0; // combining marks
  if (isFullWidth(code)) return 2;
  return 1;
}

function visibleWidth(input) {
  const text = stripAnsi(input);
  let width = 0;
  for (const char of text) width += charWidth(char);
  return width;
}

function truncateAnsi(input, maxWidth, ellipsis = '') {
  if (maxWidth <= 0) return '';
  const text = String(input || '');
  if (visibleWidth(text) <= maxWidth) return text;

  const limit = Math.max(0, maxWidth - visibleWidth(ellipsis));
  let out = '';
  let width = 0;
  for (let i = 0; i < text.length; ) {
    const char = text[i];
    if (char === '\u001b') {
      const match = text.slice(i).match(ANSI_RE);
      if (match) {
        out += match[0];
        i += match[0].length;
        continue;
      }
    }
    const cp = text.codePointAt(i);
    const symbol = String.fromCodePoint(cp);
    const cw = charWidth(symbol);
    if (width + cw > limit) break;
    out += symbol;
    width += cw;
    i += symbol.length;
  }
  return out + ellipsis;
}

function padAnsi(input, width, filler = ' ') {
  const text = String(input || '');
  const missing = width - visibleWidth(text);
  return missing > 0 ? text + filler.repeat(missing) : text;
}

function wrapPreservingIndent(line, width) {
  const match = line.match(/^(\s*)/);
  const indent = match ? match[1].slice(0, Math.max(0, width - 1)) : '';
  const body = line.slice(indent.length);
  if (visibleWidth(line) <= width) return [line];

  const chunks = [];
  const indentWidth = visibleWidth(indent);
  const available = Math.max(1, width - indentWidth);
  let current = '';
  let currentWidth = 0;
  for (const char of body) {
    const cw = charWidth(char);
    if (currentWidth + cw > available) {
      chunks.push(indent + current);
      current = '';
      currentWidth = 0;
    }
    current += char;
    currentWidth += cw;
  }
  if (current) chunks.push(indent + current);
  return chunks.length ? chunks : [line];
}

function wrapText(text, width, options = {}) {
  const { preserveWhitespace = false } = options;
  const safeWidth = Math.max(1, Math.floor(width));
  const source = String(text == null ? '' : text).replace(/\t/g, '    ');
  const result = [];

  for (const rawLine of source.split('\n')) {
    if (rawLine === '') {
      result.push('');
      continue;
    }
    if (preserveWhitespace) {
      result.push(...wrapPreservingIndent(rawLine, safeWidth));
      continue;
    }

    let line = '';
    let lineWidth = 0;
    const words = rawLine.split(/(\s+)/);

    for (const token of words) {
      if (token === '') continue;
      if (/^\s+$/.test(token)) {
        if (line !== '') {
          line += ' ';
          lineWidth += 1;
        }
        continue;
      }

      const tokenWidth = visibleWidth(token);
      if (lineWidth > 0 && lineWidth + tokenWidth > safeWidth) {
        result.push(line.trimEnd());
        line = '';
        lineWidth = 0;
      }

      if (tokenWidth > safeWidth) {
        for (const char of token) {
          const cw = charWidth(char);
          if (lineWidth + cw > safeWidth) {
            result.push(line);
            line = '';
            lineWidth = 0;
          }
          line += char;
          lineWidth += cw;
        }
        continue;
      }

      line += token;
      lineWidth += tokenWidth;
    }

    if (line !== '' || result.length === 0) result.push(line.trimEnd());
  }

  return result.length ? result : [''];
}

function splitGraphemes(text) {
  return Array.from(String(text || ''));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function ellipsizeMiddle(input, width) {
  if (width <= 1) return truncateAnsi(input, width);
  if (visibleWidth(input) <= width) return input;
  const left = Math.ceil((width - 1) / 2);
  const right = Math.floor((width - 1) / 2);
  const plain = stripAnsi(input);
  const chars = Array.from(plain);
  return chars.slice(0, left).join('') + '…' + chars.slice(chars.length - right).join('');
}

function formatTime(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function formatRelative(timestamp) {
  if (!timestamp) return '';
  const diff = Date.now() - new Date(timestamp).getTime();
  if (!Number.isFinite(diff) || diff < 0) return 'baru saja';
  const seconds = Math.floor(diff / 1000);
  if (seconds < 2) return 'baru saja';
  if (seconds < 60) return `${seconds}s lalu`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m lalu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}j lalu`;
  const days = Math.floor(hours / 24);
  return `${days}h lalu`;
}

module.exports = {
  stripAnsi,
  charWidth,
  visibleWidth,
  truncateAnsi,
  padAnsi,
  wrapText,
  wrapPreservingIndent,
  splitGraphemes,
  clamp,
  ellipsizeMiddle,
  formatTime,
  formatRelative,
};
