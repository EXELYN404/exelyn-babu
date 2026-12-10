'use strict';

const { c, palette, glyphs, lineWithBg } = require('../tui/theme');
const {
  visibleWidth,
  truncateAnsi,
  padAnsi,
  wrapText,
  stripAnsi,
} = require('../tui/text');

const ACCENT = '┃';

// The TUI uses 256-color ANSI so it survives older Termux terminals while
// still giving each block a distinct surface. These are deliberately close to
// the #16161e / #1e2030 palette used by modern terminal UIs.
const colors = {
  block: palette.surface,
  blockAlt: palette.surfaceAlt,
  notice: palette.surfaceRaised,
  userAccent: palette.user,
  aiAccent: palette.exelyn,
  noticeAccent: palette.warn,
  errorAccent: palette.error,
  toolAccent: palette.success,
};

function fit(value, width) {
  return truncateAnsi(value || '', Math.max(0, width));
}

function compose(left, right, width) {
  const rightWidth = visibleWidth(right);
  if (rightWidth >= width) return fit(right, width);
  return fit(left, Math.max(0, width - rightWidth - 1)) + ' ' + right;
}

function blockPadding(width) {
  return width >= 28 ? 2 : 1;
}

function blockInnerWidth(width) {
  return Math.max(1, width - 1 - blockPadding(width) * 2);
}

function blockLine(content, width, bgColor, accent = colors.aiAccent) {
  const padding = blockPadding(width);
  const inner = blockInnerWidth(width);
  const prefix = `${c.fg(accent)}${ACCENT}${c.reset}${' '.repeat(padding)}`;
  const suffix = ' '.repeat(padding);
  return lineWithBg(`${prefix}${padAnsi(fit(content, inner), inner)}${suffix}`, width, bgColor);
}

function wrapStyled(line, width) {
  if (visibleWidth(line) <= width) return [line];
  return wrapText(stripAnsi(line), width);
}

function renderBlock(options) {
  const {
    width,
    accent = colors.aiAccent,
    bg = colors.block,
    label = '',
    meta = '',
    bodyLines = [],
    bottomMeta = '',
  } = options;
  const inner = blockInnerWidth(width);
  const lines = [];
  if (label || meta) lines.push(blockLine(meta ? compose(label, meta, inner) : label, width, bg, accent));
  for (const raw of bodyLines) {
    for (const line of wrapStyled(raw, inner)) lines.push(blockLine(line, width, bg, accent));
  }
  if (bottomMeta) lines.push(blockLine(c.faint(bottomMeta), width, bg, accent));
  return lines;
}

function compactArgs(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return '';
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.entries(parsed)
        .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
        .join(', ');
    }
  } catch {}
  return text.replace(/\s+/g, ' ');
}

function toolMark(status, spinner = 0) {
  if (status === 'done') return c.success(glyphs.ok);
  if (status === 'failed') return c.error(glyphs.fail);
  return c.brand(glyphs.spinner[spinner % glyphs.spinner.length]);
}

function renderToolCard(message, width, state = {}) {
  const inner = blockInnerWidth(width);
  const status = message.toolStatus || 'running';
  const accent = status === 'failed' ? colors.errorAccent : status === 'done' ? colors.toolAccent : palette.brand;
  const duration = message.durationMs != null
    ? ` • ${(message.durationMs / 1000).toFixed(1)}s`
    : status !== 'running' ? ' • 0.0s' : '';
  const expanded = message.expanded === false ? false : Boolean(message.expanded) || status === 'failed';
  const hint = expanded
    ? (width >= 46 ? '[Ctrl+O tutup]' : '[^O tutup]')
    : (width >= 52 ? '[Ctrl+O untuk lihat output]' : '[^O detail]');
  const prefix = `${toolMark(status, state.spinner || 0)} ${c.strong(message.name || 'tool')}`;
  const args = compactArgs(message.content);
  const suffix = `${c.faint(duration)} ${c.faint(hint)}`;
  const available = Math.max(0, inner - visibleWidth(prefix) - visibleWidth(suffix) - 2);
  const argText = available > 3 ? truncateAnsi(args, available, '…') : '';
  const label = `${prefix}${argText ? ` ${c.muted(argText)}` : ''}${suffix}`;
  const bodyLines = [];
  if (expanded) {
    const result = String(message.result || '').trim();
    if (result) {
      const clipped = result.length > 8000 ? `${result.slice(0, 8000)}\n… output dipotong` : result;
      const rows = clipped.split('\n').slice(0, 80);
      for (const row of rows) {
        const wrapped = wrapText(stripAnsi(row), inner);
        for (const chunk of wrapped) bodyLines.push(status === 'failed' ? c.error(chunk) : c.muted(chunk));
      }
    } else {
      bodyLines.push(c.faint(status === 'running' ? 'menunggu hasil…' : '(tidak ada output)'));
    }
  }
  return renderBlock({ width, accent, bg: colors.block, label, bodyLines });
}

module.exports = {
  ACCENT,
  colors,
  compose,
  blockPadding,
  blockInnerWidth,
  renderBlock,
  renderToolCard,
};
