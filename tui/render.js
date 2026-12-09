'use strict';

const { c, palette, glyphs } = require('./theme');
const {
  visibleWidth,
  truncateAnsi,
  padAnsi,
  wrapText,
  clamp,
  formatTime,
  formatRelative,
  ellipsizeMiddle,
  stripAnsi,
} = require('./text');
const TuiRenderer = require('../ui/TuiRenderer');
const { stripSystemPromptLeak } = require('../utils/prompt_leak');

const CREW_COLORS = {
  PM: palette.brandAlt,
  Architect: palette.accent,
  Researcher: palette.info,
  Builder: palette.success,
  QA: palette.error,
};

function fit(line, width) {
  return truncateAnsi(line || '', width);
}

function compose(left, right, width) {
  const rightWidth = visibleWidth(right);
  if (rightWidth >= width) return fit(right, width);
  const leftWidth = width - rightWidth;
  return fit(left, Math.max(0, leftWidth - 1)) + ' ' + right;
}


function sectionTitle(label) {
  return c.faint(label.toUpperCase());
}

function renderHeader(state, width) {
  return TuiRenderer.renderHeader(state, width);
}

function renderSidebar(state, width, height) {
  const status = state.status || {};
  const lines = [];
  const add = (line) => lines.push(fit(line, width));
  const blank = () => add('');

  add(sectionTitle('Sesi'));
  add(c.muted(truncateAnsi(status.sessionTitle || 'sesi baru', width - 2)));
  add(c.faint(`${status.sessionMessages || 0} pesan ${glyphs.dot} ${formatRelative(state.session?.updatedAt)}`));
  blank();
  add(sectionTitle('Mode'));
  add(state.mode === 'crew' ? c.brandAlt(`${glyphs.crew} Crew · multi-agent`) : c.brand(`${glyphs.brand} Chat · single agent`));
  blank();
  add(sectionTitle('Project'));
  add(c.brand(truncateAnsi(status.project?.id || 'default', width - 2)));
  for (const folder of (status.project?.folders || []).slice(0, 4)) {
    add(`${c.faint('@' + folder.name)} ${c.muted(truncateAnsi(folder.path, Math.max(8, width - visibleWidth('@' + folder.name) - 2)))}`);
  }
  blank();
  add(sectionTitle('Status'));
  add(`${c.faint('provider')} ${c.muted(status.provider || 'n/a')}`);
  add(`${c.faint('model')} ${c.muted(ellipsizeMiddle(status.model || 'default', Math.max(8, width - 7)))}`);
  if (status.context) add(`${c.faint('context')} ${c.text(`${status.context.percent}%`)} ${c.faint(status.context.label || '')}`);
  if ((status.todos || []).length) {
    const done = status.todos.filter((todo) => todo.status === 'done').length;
    add(`${c.faint('todo')} ${c.text(`${done}/${status.todos.length}`)}`);
  }
  add(`${c.faint('memory')} ${c.text(`${status.memory?.short ?? 0} / ${status.memory?.long ?? 0} / ${status.memory?.skills ?? 0}`)}`);
  add(`${c.faint('tools')} ${c.text(String(status.toolCount ?? 0))}`);
  add(`${c.faint('approval')} ${status.autoApprove ? c.warn('auto') : c.text('manual')}`);
  add(`${c.faint('plugins')} ${c.text(String(status.pluginCount ?? 0))} ${c.faint('· termux')} ${c.text(String(status.termuxCount ?? 0))}`);
  add(`${c.faint('daemon')} ${status.daemon ? c.success('aktif') : c.faint('mati')}`);
  blank();
  add(sectionTitle('Shortcut'));
  add(`${c.key('^K')} ${c.muted('palette')}`);
  add(`${c.key('^L')} ${c.muted('bersihkan')}`);
  add(`${c.key('^T')} ${c.muted('ganti mode')}`);
  add(`${c.key('↑↓')} ${c.muted('scroll')}`);
  add(`${c.key('/help')} ${c.muted('semua perintah')}`);

  while (lines.length < height) lines.push('');
  return lines.slice(0, height);
}

function renderInline(text) {
  let out = String(text == null ? '' : text);
  out = out.replace(/`([^`]+)`/g, (_, code) => c.accent(code));
  out = out.replace(/\*\*([^*]+)\*\*/g, (_, bold) => c.strong(bold));
  out = out.replace(/__([^_]+)__/g, (_, bold) => c.strong(bold));
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, (_, pre, italic) => pre + c.italicText(c.text(italic)));
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => `${c.text(label)} ${c.faint(`(${url})`)}`);
  return out;
}

function renderMarkdown(text, width) {
  const lines = [];
  const source = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const rawLines = source.split('\n');
  let inCode = false;
  let codeLang;

  for (const raw of rawLines) {
    const fence = raw.match(/^\s*```\s*([\w.+-]*)\s*$/);
    if (fence) {
      if (!inCode) {
        inCode = true;
        codeLang = fence[1] || 'code';
        lines.push(c.faint('```' + codeLang));
      } else {
        inCode = false;
        lines.push(c.faint('```'));
      }
      continue;
    }

    if (inCode) {
      const codeWidth = Math.max(1, width - 4);
      const chunks = wrapText(raw, codeWidth, { preserveWhitespace: true });
      for (const chunk of chunks) {
        lines.push(c.accent(chunk));
      }
      continue;
    }

    if (/^\s*$/.test(raw)) {
      lines.push('');
      continue;
    }

    const heading = raw.match(/^\s*(#{1,6})\s+(.*)$/);
    if (heading) {
      const content = wrapText(heading[2], width);
      for (const chunk of content) lines.push(c.strong(c.brand(chunk)));
      continue;
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(raw)) {
      lines.push(c.faint(glyphs.line.repeat(Math.max(1, width))));
      continue;
    }

    const quote = raw.match(/^\s*>\s?(.*)$/);
    if (quote) {
      const chunks = wrapText(quote[1], Math.max(1, width - 2));
      for (const chunk of chunks) lines.push(`${c.border(glyphs.bar)} ${c.italicText(c.muted(chunk))}`);
      continue;
    }

    const bullet = raw.match(/^\s*([-*+])\s+(.*)$/);
    if (bullet) {
      const chunks = wrapText(bullet[2], Math.max(1, width - 2));
      chunks.forEach((chunk, index) => {
        lines.push(`${index === 0 ? c.brand(glyphs.bullet) : ' '} ${renderInline(chunk)}`);
      });
      continue;
    }

    const numbered = raw.match(/^\s*(\d+[.)])\s+(.*)$/);
    if (numbered) {
      const prefix = numbered[1];
      const chunks = wrapText(numbered[2], Math.max(1, width - prefix.length - 1));
      chunks.forEach((chunk, index) => {
        lines.push(`${index === 0 ? c.muted(prefix) : ' '.repeat(prefix.length)} ${renderInline(chunk)}`);
      });
      continue;
    }

    const chunks = wrapText(raw, width);
    for (const chunk of chunks) lines.push(renderInline(chunk));
  }

  if (inCode) lines.push(c.faint('```'));
  return lines;
}


function renderMessage(message, width, state) {
  if (message.role === 'tool') return TuiRenderer.renderToolCard(message, width, state);

  const status = state.status || {};
  const innerWidth = TuiRenderer.blockInnerWidth(width);
  const time = message.ts ? formatTime(message.ts) : '';
  const displayContent = ['assistant', 'user', 'system', 'error', 'plan'].includes(message.role)
    ? stripSystemPromptLeak(message.content || '')
    : message.content;
  let bodyLines;

  if (message.role === 'assistant' || message.role === 'plan') {
    bodyLines = renderMarkdown(displayContent || '', innerWidth);
  } else if (message.role === 'user') {
    bodyLines = wrapText(displayContent || '', innerWidth).map((line) => c.strong(line));
  } else if (message.role === 'error') {
    bodyLines = wrapText(displayContent || '', innerWidth).map((line) => c.error(line));
  } else if (message.role === 'crew') {
    bodyLines = wrapText(message.content || '', innerWidth).map((line) => c.muted(line));
  } else if (message.role === 'thinking') {
    bodyLines = wrapText(message.content || '', innerWidth).map((line) => c.faint(line));
  } else {
    bodyLines = renderMarkdown(displayContent || '', innerWidth);
  }

  if (message.streaming && state.busy) {
    const cursor = state.spinner % 2 === 0 ? '▌' : ' ';
    if (bodyLines.length === 0) bodyLines.push(cursor);
    else bodyLines[bodyLines.length - 1] += c.brand(cursor);
  }

  let accent = TuiRenderer.colors.aiAccent;
  let bg = TuiRenderer.colors.blockAlt;
  let label = c.exelynBold(`${glyphs.exelyn} EXELYN AGENT`);
  let meta = '';
  let bottomMeta = '';

  if (message.role === 'user') {
    accent = TuiRenderer.colors.userAccent;
    bg = TuiRenderer.colors.block;
    label = c.userBold('YOU');
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'assistant') {
    const name = message.name && !/^exelyn babu$/i.test(message.name) ? message.name : 'EXELYN AGENT';
    label = c.exelynBold(`${glyphs.exelyn} ${name}`);
    bottomMeta = [status.provider || 'n/a', status.model || 'default', time].filter(Boolean).join(' · ');
  } else if (message.role === 'system') {
    accent = TuiRenderer.colors.noticeAccent;
    bg = TuiRenderer.colors.notice;
    label = c.warn(`${glyphs.dot} ${message.guardrailBase ? 'GUARDRAIL' : 'SYSTEM'}`);
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'error') {
    accent = TuiRenderer.colors.errorAccent;
    bg = TuiRenderer.colors.notice;
    label = c.error(`${glyphs.fail} ERROR`);
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'plan') {
    accent = palette.brandAlt;
    bg = TuiRenderer.colors.block;
    label = c.brandAlt(`${glyphs.brand} PLAN`);
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'crew') {
    accent = CREW_COLORS[message.name] || palette.crew;
    bg = TuiRenderer.colors.block;
    label = `${c.fg(accent)}${glyphs.crew} ${message.name || 'Crew'}${c.reset}`;
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'thinking') {
    accent = palette.faint;
    bg = TuiRenderer.colors.blockAlt;
    label = c.faint(`${glyphs.dot} THINKING`);
  }

  return TuiRenderer.renderBlock({ width, accent, bg, label, meta, bodyLines, bottomMeta });
}

const messageCache = new WeakMap();

function messageCacheKey(message, width, state) {
  return [
    width,
    state.busy ? 1 : 0,
    state.spinner % 2,
    message.role,
    message.name || '',
    message.ts || 0,
    state.status?.provider || '',
    state.status?.model || '',
    message.streaming ? 1 : 0,
    message.expanded ? 1 : 0,
    message.toolStatus || '',
    message.content == null ? 0 : String(message.content).length,
    message.result == null ? 0 : String(message.result).length,
  ].join('|');
}

function renderMessages(messages, width, state) {
  const lines = [];
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (i > 0) lines.push('');
    const key = messageCacheKey(message, width, state);
    const cached = messageCache.get(message);
    if (cached && cached.key === key) {
      lines.push(...cached.lines);
      continue;
    }
    const rendered = renderMessage(message, width, state);
    messageCache.set(message, { key, lines: rendered });
    lines.push(...rendered);
  }
  return lines;
}


function renderWelcome(state, width) {
  return TuiRenderer.renderWelcome(state, width);
}

function layoutInput(text, cursorIndex, width) {
  return TuiRenderer.layoutInput(text, cursorIndex, width);
}

function renderInput(state, width) {
  return TuiRenderer.renderInput(state, width);
}

function overlayBox(state, width, height) {
  const overlay = state.overlay;
  if (!overlay) return { lines: [], cursor: { visible: false } };
  const boxWidth = Math.max(12, Math.min(overlay.width || 96, width - 2));
  const innerWidth = Math.max(1, boxWidth - 4);
  const maxHeight = Math.max(8, height - 2);
  const content = [];

  if (overlay.type === 'palette') {
    content.push(`${c.user(glyphs.user)} ${c.strong(overlay.query || '')}`);
    content.push('');
    const items = overlay.items || [];
    if (items.length === 0) content.push(c.faint('  tidak ada perintah yang cocok'));
    items.forEach((item, index) => {
      const selected = index === overlay.index;
      const label = selected ? `${c.inverseText(` ${item.name} `)}` : ` ${c.brand(item.name)} `;
      const description = truncateAnsi(item.description || '', Math.max(1, innerWidth - visibleWidth(item.name) - 3));
      content.push(`${selected ? c.brand('▸') : ' '} ${label} ${c.muted(description)}`);
    });
  } else if (overlay.body) {
    for (const line of overlay.body) {
      if (visibleWidth(line) <= innerWidth) content.push(line);
      else content.push(...wrapStyledLine(line, innerWidth));
    }
  } else if (overlay.items) {
    const items = overlay.items;
    items.forEach((item, index) => {
      const selected = index === overlay.index;
      const marker = item.active ? c.success(glyphs.dot) : selected ? c.brand(glyphs.arrow) : ' ';
      const label = selected ? c.inverseText(` ${item.label} `) : c.text(item.label);
      const description = item.description ? c.muted(`  ${truncateAnsi(item.description, Math.max(1, innerWidth - visibleWidth(item.label) - 4))}`) : '';
      content.push(`${marker} ${label}${description}`);
    });
  }

  const title = overlay.title || 'Panel';
  const footer = overlay.footer || 'esc tutup';
  const innerHeight = Math.min(maxHeight - 4, Math.max(1, content.length));
  let scroll = clamp(overlay.scroll || 0, 0, Math.max(0, content.length - innerHeight));
  if (overlay.items && overlay.items.length > 0) {
    if (overlay.index < scroll) scroll = overlay.index;
    if (overlay.index >= scroll + innerHeight) scroll = overlay.index - innerHeight + 1;
  }
  const visible = content.slice(scroll, scroll + innerHeight);

  const box = [];
  const titleText = ` ${title} `;
  box.push(`${c.border(glyphs.top)}${c.border(glyphs.line)}${c.reset}${c.brandBold(titleText)}${c.border(glyphs.line.repeat(Math.max(0, boxWidth - visibleWidth(titleText) - 2)))}${glyphs.cornerTopRight}${c.reset}`);
  for (let i = 0; i < innerHeight; i++) {
    const line = visible[i] || '';
    box.push(`${c.border(glyphs.bar)}${c.reset} ${padAnsi(fit(line, innerWidth), innerWidth)} ${c.border(glyphs.bar)}${c.reset}`);
  }
  box.push(`${c.border(glyphs.bottom)}${c.border(glyphs.line.repeat(Math.max(0, boxWidth - 2)))}${glyphs.cornerBottomRight}${c.reset}`);
  box.push(c.faint(`  ${footer}`));

  const top = Math.max(0, Math.floor((height - box.length) / 2));
  const left = Math.max(0, Math.floor((width - boxWidth) / 2));
  const lines = [];
  for (let i = 0; i < height; i++) {
    const boxLine = box[i - top];
    lines.push(boxLine ? ' '.repeat(left) + boxLine : '');
  }

  let cursor = { visible: false };
  if (overlay.type === 'palette') {
    cursor = { visible: true, row: top + 1, col: left + 4 + Array.from(overlay.query || '').length };
  }
  return { lines, cursor };
}

function wrapStyledLine(line, width) {
  const plain = stripAnsi(line);
  if (visibleWidth(plain) <= width) return [line];
  const prefixMatch = line.match(/^(?:\u001b\[[0-9;]*m)+/);
  const prefix = prefixMatch ? prefixMatch[0] : '';
  const chunks = wrapText(plain, width, { preserveWhitespace: /^\s/.test(plain) });
  return chunks.map((chunk) => `${prefix}${chunk}\u001b[0m`);
}


function renderFrame(state, size) {
  const width = Math.max(20, size.cols || 80);
  const height = Math.max(10, size.rows || 24);
  const header = renderHeader(state, width);
  const input = renderInput(state, width);
  const inputHeight = input.lines.length;
  const bodyTop = header.length + 1;
  const inputTop = Math.max(bodyTop + 1, height - inputHeight);
  const bodyHeight = Math.max(1, inputTop - bodyTop);
  const sidebarWidth = width >= 104 ? 28 : 0;
  const sideWidth = sidebarWidth ? sidebarWidth - 1 : 0;
  const bodyWidth = sidebarWidth ? width - sideWidth - 2 : width;
  const bodyLines = state.messages.length === 0
    ? renderWelcome(state, bodyWidth)
    : renderMessages(state.messages, bodyWidth, state);

  const maxScroll = Math.max(0, bodyLines.length - bodyHeight);
  const scroll = clamp(state.scroll || 0, 0, maxScroll);
  const start = state.messages.length === 0 ? 0 : Math.max(0, bodyLines.length - bodyHeight - scroll);
  const visibleBody = bodyLines.slice(start, start + bodyHeight);

  const lines = new Array(height).fill(TuiRenderer.paintCanvas(width));
  for (let index = 0; index < header.length && index < height; index += 1) lines[index] = header[index];

  if (sidebarWidth) {
    const sidebar = renderSidebar(state, sideWidth, bodyHeight);
    for (let index = 0; index < bodyHeight; index += 1) {
      const bodyLine = visibleBody[index] || TuiRenderer.paintCanvas(bodyWidth);
      const sideLine = TuiRenderer.paintLine(sidebar[index] || '', sideWidth, TuiRenderer.colors.canvas);
      lines[bodyTop + index] = `${sideLine}${c.border(glyphs.bar)} ${bodyLine}`;
    }
  } else {
    for (let index = 0; index < bodyHeight; index += 1) {
      lines[bodyTop + index] = visibleBody[index] || TuiRenderer.paintCanvas(width);
    }
  }

  for (let index = 0; index < input.lines.length && inputTop + index < height; index += 1) {
    lines[inputTop + index] = input.lines[index];
  }

  let cursor = input.cursor;
  if (cursor.visible) cursor.row = inputTop + input.cursorLine;

  if (state.overlay) {
    const overlay = overlayBox(state, width, bodyHeight);
    for (let index = 0; index < bodyHeight; index += 1) {
      if (overlay.lines[index] !== undefined) lines[bodyTop + index] = fit(overlay.lines[index], width);
    }
    if (overlay.cursor.visible) {
      cursor = overlay.cursor;
      cursor.row += bodyTop;
    } else {
      cursor = { visible: false };
    }
  }

  return { lines: lines.map((line) => fit(line || '', width)), cursor };
}

module.exports = {
  renderFrame,
  renderMarkdown,
  renderWelcome,
  renderHeader,
  renderInput,
  layoutInput,
  compose,
};
