'use strict';

const ESC = '\u001b[';
const RESET = `${ESC}0m`;

function fg(color) {
  return `${ESC}38;5;${color}m`;
}

function bg(color) {
  return `${ESC}48;5;${color}m`;
}

// Mascot palette: Axo's teal gills, amber check badge, slate body, and the
// red/green terminal lights. Values are xterm-256 approximations so the TUI
// still renders correctly in Termux and older terminals.
const palette = {
  text: 252,
  strong: 255,
  muted: 247,
  faint: 243,
  border: 238,
  borderBright: 240,
  surface: 235,
  surfaceAlt: 236,
  surfaceRaised: 237,
  brand: 80,
  brandDeep: 23,
  brandAlt: 208,
  accent: 221,
  user: 208,
  exelyn: 80,
  success: 41,
  warn: 208,
  error: 196,
  info: 80,
  crew: 221,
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
