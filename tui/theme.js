'use strict';

const ESC = '\u001b[';
const RESET = `${ESC}0m`;

const TRUECOLOR = (() => {
  const forced = String(process.env.EXELYN_TRUECOLOR || '').toLowerCase();
  if (/^(1|true|yes|on)$/.test(forced)) return true;
  if (/^(0|false|no|off)$/.test(forced)) return false;
  return /truecolor|24bit/.test(String(process.env.COLORTERM || '').toLowerCase());
})();

const XTERM_LEVELS = [0, 95, 135, 175, 215, 255];

function hexRgb(value) {
  const match = String(value || '').trim().match(/^#?([0-9a-f]{6})$/i);
  if (!match) return null;
  const number = parseInt(match[1], 16);
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
}

function nearest256(rgb) {
  let best = 232;
  let distance = Infinity;
  for (let index = 16; index <= 231; index += 1) {
    const offset = index - 16;
    const candidate = [
      XTERM_LEVELS[Math.floor(offset / 36)],
      XTERM_LEVELS[Math.floor((offset % 36) / 6)],
      XTERM_LEVELS[offset % 6],
    ];
    const delta = rgb.reduce((sum, channel, i) => sum + (channel - candidate[i]) ** 2, 0);
    if (delta < distance) {
      best = index;
      distance = delta;
    }
  }
  for (let index = 232; index <= 255; index += 1) {
    const level = 8 + (index - 232) * 10;
    const delta = rgb.reduce((sum, channel) => sum + (channel - level) ** 2, 0);
    if (delta < distance) {
      best = index;
      distance = delta;
    }
  }
  return best;
}

function colorCode(color, background = false) {
  if (typeof color === 'number') return `${ESC}${background ? 48 : 38};5;${color}m`;
  const rgb = hexRgb(color);
  if (!rgb) return `${ESC}${background ? 48 : 38};5;${color}m`;
  if (TRUECOLOR) return `${ESC}${background ? 48 : 38};2;${rgb.join(';')}m`;
  return `${ESC}${background ? 48 : 38};5;${nearest256(rgb)}m`;
}

function fg(color) {
  return colorCode(color, false);
}

function bg(color) {
  return colorCode(color, true);
}

// OpenCode's default dark palette. Hex values are used verbatim on terminals
// with truecolor; older Termux terminals get the nearest xterm-256 color.
const palette = {
  text: '#ffffff',
  strong: '#ffffff',
  muted: '#808080',
  faint: '#606060',
  border: '#484848',
  borderBright: '#606060',
  surface: '#080808',
  surfaceAlt: '#141414',
  surfaceRaised: '#202020',
  brand: '#7699fe',
  brandDeep: '#23344b',
  brandAlt: '#fab283',
  accent: '#56b6c2',
  user: '#fab283',
  exelyn: '#9d7cd8',
  success: '#9ee77a',
  warn: '#f5a742',
  error: '#ef6c6c',
  info: '#7699fe',
  crew: '#e5c07b',
  syntaxComment: '#808080',
  syntaxKeyword: '#9d7cd8',
  syntaxFunction: '#fab283',
  syntaxVariable: '#e06c75',
  syntaxString: '#7fd88f',
  syntaxNumber: '#f5a742',
  syntaxType: '#e5c07b',
  syntaxOperator: '#56b6c2',
  syntaxPunctuation: '#eeeeee',
  markdownText: '#eeeeee',
  markdownHeading: '#9d7cd8',
  markdownLink: '#fab283',
  markdownLinkText: '#56b6c2',
  markdownCode: '#7fd88f',
  markdownBlockQuote: '#e5c07b',
  markdownEmphasis: '#e5c07b',
  markdownStrong: '#f5a742',
  markdownHorizontalRule: '#808080',
  markdownListItem: '#fab283',
  markdownListEnumeration: '#56b6c2',
  diffAdded: '#4fd6be',
  diffRemoved: '#c53b53',
  diffContext: '#828bb8',
  diffAddedBg: '#20303b',
  diffRemovedBg: '#37222c',
  diffHighlightAdded: '#b8db87',
  diffHighlightRemoved: '#e26a75',
};

const glyphs = {
  brand: '◈',
  user: '›',
  exelyn: '◆',
  crew: '▸',
  tool: '·',
  ok: '✓',
  fail: '✗',
  dot: '●',
  bullet: '•',
  arrow: '→',
  bar: '│',
  top: '╭',
  bottom: '╰',
  cornerTopRight: '╮',
  cornerBottomRight: '╯',
  line: '─',
  heavyLine: '━',
  spinner: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
};

function style(color, text, extra = '') {
  return `${fg(color)}${extra}${text}${RESET}`;
}

const c = {
  reset: RESET,
  bold: `${ESC}1m`,
  dim: `${ESC}2m`,
  italic: `${ESC}3m`,
  underline: `${ESC}4m`,
  inverse: `${ESC}7m`,
  fg,
  bg,
  text: (s) => style(palette.text, s),
  strong: (s) => style(palette.strong, s, c.bold),
  muted: (s) => style(palette.muted, s),
  faint: (s) => style(palette.faint, s),
  brand: (s) => style(palette.brand, s),
  brandBold: (s) => style(palette.brand, s, c.bold),
  brandAlt: (s) => style(palette.brandAlt, s),
  brandAltBold: (s) => style(palette.brandAlt, s, c.bold),
  accent: (s) => style(palette.accent, s),
  user: (s) => style(palette.user, s),
  userBold: (s) => style(palette.user, s, c.bold),
  exelyn: (s) => style(palette.exelyn, s),
  exelynBold: (s) => style(palette.exelyn, s, c.bold),
  success: (s) => style(palette.success, s),
  warn: (s) => style(palette.warn, s),
  error: (s) => style(palette.error, s),
  info: (s) => style(palette.info, s),
  crew: (s) => style(palette.crew, s),
  border: (s) => style(palette.border, s),
  borderBright: (s) => style(palette.borderBright, s),
  syntaxComment: (s) => style(palette.syntaxComment, s),
  syntaxKeyword: (s) => style(palette.syntaxKeyword, s, c.bold),
  syntaxFunction: (s) => style(palette.syntaxFunction, s),
  syntaxVariable: (s) => style(palette.syntaxVariable, s),
  syntaxString: (s) => style(palette.syntaxString, s),
  syntaxNumber: (s) => style(palette.syntaxNumber, s),
  syntaxType: (s) => style(palette.syntaxType, s),
  syntaxOperator: (s) => style(palette.syntaxOperator, s),
  syntaxPunctuation: (s) => style(palette.syntaxPunctuation, s),
  markdownText: (s) => style(palette.markdownText, s),
  markdownHeading: (s) => style(palette.markdownHeading, s, c.bold),
  markdownLink: (s) => style(palette.markdownLink, s),
  markdownLinkText: (s) => style(palette.markdownLinkText, s),
  markdownCode: (s) => style(palette.markdownCode, s),
  markdownBlockQuote: (s) => style(palette.markdownBlockQuote, s),
  markdownEmphasis: (s) => style(palette.markdownEmphasis, s, c.italic),
  markdownStrong: (s) => style(palette.markdownStrong, s, c.bold),
  markdownHorizontalRule: (s) => style(palette.markdownHorizontalRule, s),
  markdownListItem: (s) => style(palette.markdownListItem, s),
  markdownListEnumeration: (s) => style(palette.markdownListEnumeration, s),
  diffAdded: (s) => style(palette.diffAdded, s),
  diffRemoved: (s) => style(palette.diffRemoved, s),
  diffContext: (s) => style(palette.diffContext, s),
  diffHighlightAdded: (s) => style(palette.diffHighlightAdded, s),
  diffHighlightRemoved: (s) => style(palette.diffHighlightRemoved, s),
  italicText: (s) => `${c.italic}${s}${RESET}`,
  inverseText: (s) => `${bg(palette.brand)}${fg(0)}${c.bold}${s}${RESET}`,
  chip: (s) => `${bg(palette.surfaceRaised)}${fg(palette.muted)} ${s} ${RESET}`,
  chipActive: (s) => `${bg(palette.brand)}${fg(0)}${c.bold} ${s} ${RESET}`,
  key: (s) => `${fg(palette.brandAlt)}${c.bold}${s}${RESET}`,
};

// Paint a full line with a background while keeping inline styling intact.
function lineWithBg(content, width, bgColor, fgColor = palette.text) {
  const bgc = bg(bgColor);
  const fgc = fg(fgColor);
  const plainWidth = require('./text').visibleWidth(content);
  const padding = ' '.repeat(Math.max(0, width - plainWidth));
  const normalized = String(content).replace(/\u001b\[0m/g, `\u001b[0m${bgc}${fgc}`);
  return `${bgc}${fgc}${normalized}${padding}${RESET}`;
}

function gradient(colors, text) {
  const chars = Array.from(String(text));
  const step = colors.length > 1 ? (colors.length - 1) / Math.max(1, chars.length - 1) : 0;
  return chars
    .map((char, i) => {
      const color = colors[Math.round(i * step)] || colors[colors.length - 1];
      return `${fg(color)}${char}`;
    })
    .join('') + RESET;
}

module.exports = { palette, glyphs, c, lineWithBg, gradient, RESET };
