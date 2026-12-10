'use strict';

const fs = require('fs');
const path = require('path');
const { c, gradient } = require('./theme');
const { visibleWidth } = require('./text');

const FALLBACK_ART = [
  '█▀▀ █ █ █▀▀ █   █ █ █▀█     █▀▄ █▀█ █▀▄ █ █',
  '█▀▀ ▄▀▄ █▀▀ █   ▀█▀ █ █     █▀▄ █▀█ █▀▄ █ █',
  '▀▀▀ ▀ ▀ ▀▀▀ ▀▀▀  ▀  ▀ ▀     ▀▀  ▀ ▀ ▀▀  ▀▀▀',
];

function loadArt() {
  try {
    const file = path.join(__dirname, '..', 'banner exelyn.txt');
    const lines = fs.readFileSync(file, 'utf8').replace(/\r/g, '').split('\n').filter(Boolean);
    if (lines.length >= 3) return lines.slice(0, 3);
  } catch {}
  return FALLBACK_ART;
}

const ART = loadArt();

const COLORS = [51, 45, 39, 33, 27, 21, 214, 208, 202];

function paint(line) {
  return gradient(COLORS, line);
}

function wordmark() {
  return ART.slice();
}

function fullBanner() {
  return [...ART.map(paint), c.faint('terminal intelligence · android + desktop')];
}

function compactBanner(options = {}) {
  const version = options.version ? ` ${c.faint(options.version)}` : '';
  return [`${c.brandBold('◈ EXELYN BABU')}${version}`];
}

function renderBanner(width, options = {}) {
  const artWidth = Math.max(...ART.map((line) => visibleWidth(line)));
  if (width >= artWidth + 2) return fullBanner();
  if (width >= 24) return compactBanner(options);
  return [`${c.brandBold('◈ EXELYN')}`];
}

module.exports = { wordmark, fullBanner, compactBanner, renderBanner };
