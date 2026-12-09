'use strict';

const { c, gradient } = require('./theme');
const { visibleWidth } = require('./text');

// A compact 5x5 block font keeps the wordmark readable on both a phone
// terminal and a desktop terminal without depending on figlet.
const FONT = {
  E: ['█████', '█    ', '████ ', '█    ', '█████'],
  X: ['█   █', '█   █', ' █ █ ', '  █  ', ' █ █ '],
  L: ['█    ', '█    ', '█    ', '█    ', '█████'],
  Y: ['█   █', '█   █', ' █ █ ', '  █  ', '  █  '],
  N: ['█   █', '██  █', '█ █ █', '█  ██', '█   █'],
  B: ['████ ', '█   █', '████ ', '█   █', '████ '],
  A: [' ███ ', '█   █', '█████', '█   █', '█   █'],
  U: ['█   █', '█   █', '█   █', '█   █', ' ███ '],
  ' ': ['  ', '  ', '  ', '  ', '  '],
};

const EXELYN_COLORS = [51, 45, 39, 33, 27, 21];
const BABU_COLORS = [220, 214, 208, 202];

function buildRows(word) {
  const rows = ['', '', '', '', ''];
  for (const letter of word) {
    const glyph = FONT[letter] || FONT[' '];
    for (let row = 0; row < 5; row++) {
      rows[row] += glyph[row] + (letter === ' ' ? '' : ' ');
    }
  }
  return rows.map((row) => row.replace(/\s+$/, ''));
}

function paintSegment(segment, colors) {
  if (!segment) return '';
  return gradient(colors, segment);
}

function wordmark() {
  const exelyn = buildRows('EXELYN');
  const babu = buildRows('BABU');
  return exelyn.map((row, index) => {
    const left = paintSegment(row, EXELYN_COLORS);
    const right = paintSegment(babu[index], BABU_COLORS);
    return `${left}   ${right}`;
  });
}

function fullBanner(options = {}) {
  const version = options.version || '';
  const provider = options.provider || '';
  const rows = wordmark();
  const meta = [
    c.brand('terminal intelligence'),
    c.faint('·'),
    c.muted('crew multi-agent'),
    c.faint('·'),
    c.muted('memory'),
    version ? `${c.faint('·')} ${c.muted(version)}` : '',
    provider ? `${c.faint('·')} ${c.muted(provider)}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return [...rows, '', `  ${meta}`];
}

function compactBanner(options = {}) {
  const version = options.version || '';
  const line = `  ${c.brandBold('◈  E X E L Y N   B A B U')}`;
  const sub = `     ${c.muted('terminal intelligence')} ${c.faint('·')} ${c.muted('crew')} ${c.faint('·')} ${c.muted('memory')}${version ? ` ${c.faint('·')} ${c.muted(version)}` : ''}`;
  return [line, sub];
}

function renderBanner(width, options = {}) {
  const full = fullBanner(options);
  const fullWidth = Math.max(...full.map((line) => visibleWidth(line)));
  if (width >= fullWidth + 4) return full;
  if (width >= 42) return compactBanner(options);
  return [`  ${c.brandBold('◈ EXELYN BABU')}`];
}

module.exports = { wordmark, fullBanner, compactBanner, renderBanner };
