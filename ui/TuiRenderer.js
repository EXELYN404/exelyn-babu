'use strict';

const { c, palette, glyphs, lineWithBg } = require('../tui/theme');
const {
  visibleWidth,
  truncateAnsi,
  padAnsi,
  wrapText,
  charWidth,
  formatTime,
  ellipsizeMiddle,
  stripAnsi,
} = require('../tui/text');

const ACCENT = '┃';

// The TUI uses 256-color ANSI so it survives older Termux terminals while
// still giving each block a distinct surface. These are deliberately close to
// the #16161e / #1e2030 palette used by modern terminal UIs.
const colors = {
  canvas: 234,
  header: 234,
  headerAlt: 235,
  block: 236,
  blockAlt: 235,
  notice: 235,
  input: 235,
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

function paintLine(content, width, bgColor = colors.canvas) {
  return lineWithBg(fit(content, width), width, bgColor);
}

function paintCanvas(width) {
  return paintLine('', width);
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
  const expanded = Boolean(message.expanded);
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

function renderHeader(state, width) {
  const status = state.status || {};
  const workspace = status.workspace || status.project?.folders?.[0]?.path || process.cwd();
  const provider = status.provider || 'n/a';
  const model = status.model || 'default';
  const online = status.online !== false;
  const dot = online ? c.success(glyphs.dot) : c.error(glyphs.dot);
  const clock = formatTime(new Date());
  const modelText = `${provider} · ${model}`;
  const shortModel = width < 56 ? provider : modelText;
  const onlineText = online ? c.success('online') : c.error('offline');

  const brandName = width < 30 ? '◈ EXELYN' : '◈ EXELYN AGENT';
  if (width < 80) {
    const first = compose(`${c.brandBold(brandName)}`, `${dot} ${c.faint(clock)}`, width);
    const second = compose(`${c.faint('workspace')} ${c.muted(ellipsizeMiddle(workspace, Math.max(8, width - 16)))}`, c.muted(shortModel), width);
    return [
      lineWithBg(first, width, colors.header),
      lineWithBg(second, width, colors.headerAlt),
    ];
  }

  const right = `${dot} ${onlineText} ${c.muted(modelText)} ${c.faint('·')} ${c.faint(clock)}`;
  const leftBudget = Math.max(18, width - visibleWidth(right) - 1);
  const brand = c.brandBold('◈ EXELYN AGENT');
  const workspaceBudget = Math.max(8, leftBudget - visibleWidth(brand) - 3);
  const left = `${brand} ${c.faint('·')} ${c.muted(ellipsizeMiddle(workspace, workspaceBudget))}`;
  return [lineWithBg(compose(left, right, width), width, colors.header)];
}

function renderWelcome(state, width) {
  const status = state.status || {};
  const workspace = status.workspace || process.cwd();
  const body = [
    c.muted('Tulis pesan atau /help untuk semua perintah.'),
    '',
    `${c.faint('workspace')} ${c.text(ellipsizeMiddle(workspace, Math.max(12, blockInnerWidth(width) - 12)))}`,
    `${c.faint('model')} ${c.text(`${status.provider || 'n/a'} · ${status.model || 'default'}`)}`,
    `${c.faint('tools')} ${c.text(String(status.toolCount ?? 0))} ${c.faint('·')} ${c.faint('approval')} ${status.autoApprove ? c.warn('auto') : c.text('manual')}`,
  ];
  return renderBlock({
    width,
    accent: palette.brand,
    bg: colors.block,
    label: `${c.brandBold('EXELYN AGENT')} ${c.faint('· terminal intelligence')}`,
    bodyLines: body,
  });
}

function layoutInput(text, cursorIndex, width) {
  const safeWidth = Math.max(1, width);
  const chars = Array.from(text || '');
  let line = 0;
  let col = 0;
  const lines = [''];
  let cursorLine = 0;
  let cursorCol = 0;
  let index = 0;

  for (const char of chars) {
    if (index === cursorIndex) {
      cursorLine = line;
      cursorCol = col;
    }
    if (char === '\n') {
      lines.push('');
      line += 1;
      col = 0;
    } else {
      const widthChar = charWidth(char);
      if (col + widthChar > safeWidth) {
        lines.push('');
        line += 1;
        col = 0;
      }
      lines[line] += char;
      col += widthChar;
    }
    index += 1;
  }
  if (index === cursorIndex) {
    cursorLine = line;
    cursorCol = col;
  }
  return { lines, cursorLine, cursorCol };
}

function renderInput(state, width) {
  const padding = blockPadding(width);
  const inner = blockInnerWidth(width);
  const busy = Boolean(state.busy);
  const text = state.input?.text || '';
  const cursorIndex = state.input?.cursor ?? text.length;
  const prompt = '› ';
  const textWidth = Math.max(1, inner - visibleWidth(prompt));
  const layout = layoutInput(text, cursorIndex, textWidth);
  const accent = state.mode === 'crew' ? palette.brandAlt : colors.userAccent;
  const spinner = glyphs.spinner[(state.spinner || 0) % glyphs.spinner.length];
  const stepText = (state.steps || []).map((step) => {
    const mark = step.status === 'done' ? c.success(glyphs.ok) : step.status === 'failed' ? c.error(glyphs.fail) : c.brand(glyphs.dot);
    return `${mark} ${c.muted(step.role)}`;
  }).join(c.faint(' → '));
  const busyText = `${state.busyLabel || 'bekerja…'}${state.elapsed ? ` · ${state.elapsed}s` : ''}${stepText ? `  ${stepText}` : ''}`;
  const placeholder = busy
    ? `${spinner} ${busyText}`
    : state.mode === 'crew'
      ? 'Tulis task buat tim crew…'
      : 'Tulis pesan…';
  const lines = [];
  const toast = state.toast && state.toast.until > Date.now() ? state.toast : null;
  if (toast) {
    const dot = toast.kind === 'error' ? c.error(glyphs.dot) : toast.kind === 'success' ? c.success(glyphs.dot) : c.warn(glyphs.dot);
    lines.push(blockLine(`${dot} ${c.text(toast.text)}`, width, colors.input, accent));
  }
  const contentOffset = toast ? 1 : 0;

  for (let index = 0; index < layout.lines.length; index += 1) {
    const raw = layout.lines[index];
    const shown = raw === '' && index === 0 && !text ? c.faint(placeholder) : raw;
    const marker = index === 0 ? c.user(prompt) : ' '.repeat(visibleWidth(prompt));
    lines.push(blockLine(`${marker}${shown}`, width, colors.input, accent));
  }

  const scrollPrefix = state.scroll > 0 ? `${c.faint('↑')} ${c.text(String(state.scroll))}  ` : '';
  const hint = width >= 64
    ? `${scrollPrefix}${c.faint('Enter kirim')} ${c.faint('•')} ${c.faint('Ctrl+O buka detail tool')} ${c.faint('•')} ${c.faint('Ctrl+K menu')} ${c.faint('•')} ${c.faint('/help')}`
    : width >= 34
      ? `${scrollPrefix}${c.faint('Enter kirim')} ${c.faint('•')} ${c.faint('^O tool')} ${c.faint('•')} ${c.faint('/help')}`
      : `${scrollPrefix}${c.faint('Enter')} ${c.faint('•')} ${c.faint('^O tool')}`;
  lines.push(blockLine(hint, width, colors.input, accent));

  const cursor = {
    visible: !busy && state.screen === 'chat',
    row: 0,
    col: 1 + padding + visibleWidth(prompt) + layout.cursorCol,
  };
  return { lines, cursor, cursorLine: contentOffset + layout.cursorLine, innerWidth: textWidth };
}

module.exports = {
  ACCENT,
  colors,
  compose,
  blockPadding,
  blockInnerWidth,
  paintLine,
  paintCanvas,
  renderBlock,
  renderHeader,
  renderWelcome,
  renderToolCard,
  renderInput,
  layoutInput,
};
