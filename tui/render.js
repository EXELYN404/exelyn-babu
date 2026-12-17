'use strict';

const { c, palette, glyphs, lineWithBg } = require('./theme');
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
const { renderBanner, compactBanner } = require('./banner');
const TuiRenderer = require('../ui/TuiRenderer');
const { highlightCodeLine } = require('../ui/syntax');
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

function rule(width, color = palette.border) {
  return c.fg(color) + glyphs.line.repeat(Math.max(0, width)) + c.reset;
}

function sectionTitle(label) {
  return c.faint(label.toUpperCase());
}

function renderHeader(state, width, compact) {
  const status = state.status || {};
  const version = status.version || '';
  const provider = status.provider || 'n/a';
  const model = status.model || 'default';
  const online = status.online !== false;
  const dot = online ? c.success(glyphs.dot) : c.error(glyphs.dot);
  const providerMark = status.providerConnected
    ? c.success(' ✓')
    : status.providerHasKey
      ? c.warn(' !')
      : c.error(' ✗');
  const clock = formatTime(new Date());
  const mode = state.mode === 'crew' ? c.brandAltBold('CREW') : c.brandBold('CHAT');

  if (width < 24) {
    const left = c.brandBold(`${glyphs.brand} EXELYN BABU`);
    const left2 = `${mode} ${c.faint('·')} ${c.muted(truncateAnsi(provider, Math.max(6, width - 8)))}`;
    return [lineWithBg(compose(left, dot, width), width, palette.surface), lineWithBg(left2, width, palette.surfaceAlt)];
  }

  if (width < 60) {
    const left = c.brandBold(`${glyphs.brand} EXELYN BABU`);
    const right = `${dot} ${c.muted(clock)}`;
    const left2 = `${mode} ${c.faint('·')} ${c.muted(truncateAnsi(`${provider} · ${model}`, Math.max(8, width - 12), '…'))}`;
    return [lineWithBg(compose(left, right, width), width, palette.surface), lineWithBg(left2, width, palette.surfaceAlt)];
  }

  if (compact) {
    const left = `${c.brandBold(`${glyphs.brand} EXELYN BABU`)} ${c.faint(version)}`;
    const ctx = status.context ? ` ${c.faint('·')} ${c.faint('ctx')} ${c.text(`${status.context.percent}%`)}` : '';
    const right =
      width < 80
        ? `${dot} ${c.muted(provider)} ${c.faint('·')} ${c.muted(clock)}${ctx}`
        : `${dot} ${online ? c.success('online') : c.error('offline')} ${c.muted(provider)}${providerMark} ${c.faint('·')} ${c.muted(clock)}${ctx}`;
    const right2 =
      width < 72
        ? `${c.faint('mem')} ${c.text(String(status.memory?.short ?? 0))}`
        : `${c.faint('mem')} ${c.text(String(status.memory?.short ?? 0))} ${c.faint('·')} ${c.faint('skills')} ${c.text(String(status.memory?.skills ?? 0))}`;
    const left2Budget = Math.max(12, width - visibleWidth(right2) - 1);
    const left2 = truncateAnsi(
      `${mode} ${c.faint('·')} ${c.muted(status.sessionTitle || 'sesi baru')} ${c.faint('·')} ${c.muted(model)}`,
      left2Budget,
      '…'
    );
    return [lineWithBg(compose(left, right, width), width, palette.surface), lineWithBg(compose(left2, right2, width), width, palette.surfaceAlt)];
  }

  const left = `${c.brandBold(`${glyphs.brand}  EXELYN BABU`)}  ${c.faint(version)}`;
  const ctx = status.context ? `   ${c.faint('ctx')} ${c.text(`${status.context.percent}%`)}` : '';
  const right = `${dot} ${online ? c.success('online') : c.error('offline')}   ${c.muted(provider)}${providerMark} ${c.faint('·')} ${c.muted(model)}${ctx}   ${c.faint(clock)}`;
  const tabs =
    (state.mode === 'crew' ? c.chipActive('Crew') : c.chip('Crew')) +
    ' ' +
    (state.mode === 'crew' ? c.chip('Chat') : c.chipActive('Chat')) +
    '   ' +
    c.muted(truncateAnsi(status.sessionTitle || 'sesi new', 34));
  const right2 = `${c.faint('memory')} ${c.text(String(status.memory?.short ?? 0))} ${c.faint('/')} ${c.text(String(status.memory?.long ?? 0))} ${c.faint('/')} ${c.text(String(status.memory?.skills ?? 0))}   ${c.faint('msgs')} ${c.text(String(status.sessionMessages ?? 0))}`;
  return [lineWithBg(compose(left, right, width), width, palette.surface), lineWithBg(compose(tabs, right2, width), width, palette.surfaceAlt)];
}

function renderSidebar(state, width, height) {
  const status = state.status || {};
  const lines = [];
  const add = (line) => lines.push(fit(line, width));
  const blank = () => add('');

  add(sectionTitle('Sesi'));
  add(c.muted(truncateAnsi(status.sessionTitle || 'sesi new', width - 2)));
  add(c.faint(`${status.sessionMessages || 0} messages ${glyphs.dot} ${formatRelative(state.session?.updatedAt)}`));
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
  add(`${c.faint('provider')} ${c.muted(status.provider || 'n/a')} ${status.providerConnected ? c.success('connected') : status.providerHasKey ? c.warn('saved, not tested') : c.error('no key')}`);
  add(`${c.faint('model')} ${c.muted(ellipsizeMiddle(status.model || 'default', Math.max(8, width - 7)))}`);
  if (status.context) add(`${c.faint('context')} ${c.text(`${status.context.percent}%`)} ${c.faint(status.context.label || '')}`);
  if ((status.todos || []).length) {
    const done = status.todos.filter((todo) => todo.status === 'done').length;
    add(`${c.faint('todo')} ${c.text(`${done}/${status.todos.length}`)}`);
  }
  add(`${c.faint('memory')} ${c.text(`${status.memory?.short ?? 0} / ${status.memory?.long ?? 0} / ${status.memory?.skills ?? 0}`)}`);
  add(`${c.faint('tools')} ${c.text(String(status.toolCount ?? 0))}`);
  const approval = status.approvalMode || (status.autoApprove ? 'auto' : 'manual');
  add(`${c.faint('approval')} ${approval === 'full' ? c.error('full access') : approval === 'auto' ? c.warn('auto') : c.text('manual')}`);
  add(`${c.faint('plan')} ${status.planMode ? c.warn('on') : c.faint('off')}`);
  if (status.offline) add(`${c.faint('mode')} ${c.warn('offline · ollama')}`);
  if (status.queueCount) add(`${c.faint('queue')} ${c.text(String(status.queueCount))} ${c.faint('messages')}`);
  if (status.usage?.estimatedTokens) {
    const cost = Number(status.usage.estimatedCost || 0);
    add(`${c.faint('usage')} ${c.text(String(status.usage.estimatedTokens))} tok${cost ? ` ${c.faint('·')} $${cost.toFixed(4)}` : ''}`);
  }
  add(`${c.faint('plugins')} ${c.text(String(status.pluginCount ?? 0))} ${c.faint('· termux')} ${c.text(String(status.termuxCount ?? 0))}`);
  add(`${c.faint('daemon')} ${status.daemon ? c.success('on') : c.faint('off')}`);
  add(`${c.faint('ambient')} ${status.ambient?.active ? c.success('on') : c.faint('off')}${status.ambient?.files ? c.faint(` · ${status.ambient.files} files`) : ''}`);
  if (status.attached) add(`${c.faint('attach')} ${c.info(truncateAnsi(status.attached, Math.max(8, width - 8)))}`);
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
  out = out.replace(/`([^`]+)`/g, (_, code) => c.markdownCode(code));
  out = out.replace(/\*\*([^*]+)\*\*/g, (_, bold) => c.markdownStrong(bold));
  out = out.replace(/__([^_]+)__/g, (_, bold) => c.markdownStrong(bold));
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, (_, pre, italic) => pre + c.markdownEmphasis(italic));
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => `${c.markdownLink(label)} ${c.markdownLinkText(`(${url})`)}`);
  return out;
}

function renderCodeBlock(codeLines, lang, width) {
  const label = String(lang || 'code').trim() || 'code';
  const inner = Math.max(1, width - 4);
  const ruleWidth = Math.max(0, width - visibleWidth(`┌ ${label} `) - 1);
  const lines = [`${c.faint('┌')} ${c.markdownLink(label)}${ruleWidth ? ` ${c.faint('─'.repeat(ruleWidth))}` : ''}`];
  for (const raw of codeLines) {
    const chunks = wrapText(String(raw == null ? '' : raw), inner, { preserveWhitespace: true });
    for (const chunk of chunks) lines.push(`${c.faint(glyphs.bar)} ${highlightCodeLine(chunk, label)}`);
  }
  lines.push(`${c.faint('└')}`);
  return lines;
}

function splitTableRow(line) {
  return String(line || '')
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparator(line) {
  const value = String(line || '').trim();
  return value.includes('|') && value.includes('-') && /^\|?[\s:|-]+\|?[\s:|-]*$/.test(value);
}

function collectTable(rawLines, start) {
  const rows = [];
  let index = start;
  while (index < rawLines.length && String(rawLines[index]).trim().startsWith('|')) {
    if (!isTableSeparator(rawLines[index])) rows.push(splitTableRow(rawLines[index]));
    index += 1;
  }
  return { rows, end: index };
}

function renderTable(rows, width) {
  if (!rows.length) return [];
  const columns = Math.max(...rows.map((row) => row.length));
  if (columns < 2 || width < 24) {
    return rows.map((row) => fit(row.join(' · '), width));
  }
  const normalized = rows.map((row) => Array.from({ length: columns }, (_, index) => row[index] || ''));
  const natural = Array.from({ length: columns }, (_, column) =>
    Math.max(3, ...normalized.map((row) => visibleWidth(stripAnsi(renderInline(row[column])))))
  );
  const available = Math.max(columns * 3, width - (columns + 1) - columns * 2);
  let total = natural.reduce((sum, value) => sum + value, 0);
  const widths = natural.slice();
  while (total > available) {
    let changed = false;
    for (let index = 0; index < widths.length && total > available; index += 1) {
      if (widths[index] > 3) {
        widths[index] -= 1;
        total -= 1;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const border = (left, middle, right) =>
    c.faint(left + widths.map((value) => '─'.repeat(value + 2)).join(middle) + right);
  const rowLine = (row, header = false) => {
    const cells = row.map((cell, index) => {
      const text = truncateAnsi(renderInline(cell), widths[index], '…');
      return ` ${padAnsi(text, widths[index])} `;
    });
    const line = `${c.faint('│')}${cells.join(c.faint('│'))}${c.faint('│')}`;
    return header ? c.strong(line) : line;
  };
  const lines = [border('┌', '┬', '┐')];
  normalized.forEach((row, index) => {
    lines.push(rowLine(row, index === 0));
    if (index === 0) lines.push(border('├', '┼', '┤'));
  });
  lines.push(border('└', '┴', '┘'));
  return lines;
}

function renderMarkdown(text, width) {
  const lines = [];
  const source = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const rawLines = source.split('\n');
  let inCode = false;
  let codeLang = '';
  let codeLines = [];
  let inChoices = false;

  for (let index = 0; index < rawLines.length; index += 1) {
    const raw = rawLines[index];
    const fence = raw.match(/^\s*```\s*([\w.+-]*)\s*$/);
    if (fence) {
      if (!inCode) {
        inCode = true;
        codeLang = fence[1] || 'code';
        codeLines = [];
      } else {
        lines.push(...renderCodeBlock(codeLines, codeLang, width));
        inCode = false;
        codeLang = '';
        codeLines = [];
      }
      continue;
    }

    if (inCode) {
      codeLines.push(raw);
      continue;
    }

    if (String(raw).trim().startsWith('|') && isTableSeparator(rawLines[index + 1])) {
      const table = collectTable(rawLines, index);
      lines.push(...renderTable(table.rows, width));
      index = table.end - 1;
      continue;
    }

    if (/^\s*$/.test(raw)) {
      inChoices = false;
      lines.push('');
      continue;
    }

    const choices = raw.match(/^\s*(?:#{1,6}\s*)?(pilihan|opsi|options?)\b\s*[:：]?\s*$/i);
    if (choices) {
      lines.push(c.brandAlt(`◇ ${choices[1].toUpperCase()}`));
      inChoices = true;
      continue;
    }

    const heading = raw.match(/^\s*(#{1,6})\s+(.*)$/);
    if (heading) {
      const content = wrapText(heading[2], width);
      for (const chunk of content) lines.push(c.markdownHeading(chunk));
      continue;
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(raw)) {
      lines.push(c.markdownHorizontalRule(glyphs.line.repeat(Math.max(1, width))));
      continue;
    }

    const quote = raw.match(/^\s*>\s?(.*)$/);
    if (quote) {
      const chunks = wrapText(quote[1], Math.max(1, width - 2));
      for (const chunk of chunks) lines.push(`${c.border(glyphs.bar)} ${c.markdownBlockQuote(chunk)}`);
      continue;
    }

    const task = raw.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (task) {
      const checked = task[1].toLowerCase() === 'x';
      const box = checked ? c.success('☑') : c.muted('☐');
      const chunks = wrapText(task[2], Math.max(1, width - 2));
      chunks.forEach((chunk, offset) => {
        lines.push(`${offset === 0 ? box : ' '} ${renderInline(chunk)}`);
      });
      continue;
    }

    const bullet = raw.match(/^\s*([-*+])\s+(.*)$/);
    if (bullet) {
      const chunks = wrapText(bullet[2], Math.max(1, width - 2));
      chunks.forEach((chunk, offset) => {
        const marker = inChoices ? c.markdownListEnumeration('?') : c.markdownListItem(glyphs.bullet);
        lines.push(`${offset === 0 ? marker : ' '} ${renderInline(chunk)}`);
      });
      continue;
    }

    const numbered = raw.match(/^\s*(\d+[.)])\s+(.*)$/);
    if (numbered) {
      const prefix = numbered[1];
      const chunks = wrapText(numbered[2], Math.max(1, width - prefix.length - 1));
      chunks.forEach((chunk, offset) => {
        const marker = c.markdownListEnumeration(prefix);
        lines.push(`${offset === 0 ? marker : ' '.repeat(prefix.length)} ${renderInline(chunk)}`);
      });
      continue;
    }

    const chunks = wrapText(raw, width);
    for (const chunk of chunks) lines.push(renderInline(chunk));
  }

  if (inCode) lines.push(...renderCodeBlock(codeLines, codeLang, width));
  return lines;
}

function renderThinking(message, width, state) {
  const raw = boundedRenderText(String(message.content || '').replace(/\[REDACTED\]/g, ''), message.streaming).trim();
  const streaming = Boolean(message.streaming);
  if (!raw && !streaming) return [];
  const elapsedMs = message.durationMs != null
    ? message.durationMs
    : (streaming && message.startedAt ? Math.max(0, Date.now() - message.startedAt) : 0);
  const duration = elapsedMs ? `${(elapsedMs / 1000).toFixed(1)}s` : '';
  const titleMatch = raw.match(/^\*\*([^*\n]+)\*\*(?:\r?\n\r?\n|$)/);
  const title = titleMatch ? titleMatch[1].trim() : '';
  const content = titleMatch ? raw.slice(titleMatch[0].length).trim() : raw;
  const spinner = glyphs.spinner[(state.spinner || 0) % glyphs.spinner.length];
  const marker = streaming ? spinner : (message.draft ? '✎' : '✦');
  const name = streaming ? 'Thinking' : (message.draft ? 'Draft' : 'Thought');
  const label = `${c.accent(marker)} ${c.accent(name)}${title ? c.muted(` · ${title}`) : ''}`;
  const meta = message.draft
    ? c.faint('discarded stream')
    : streaming
      ? c.faint([duration, 'live'].filter(Boolean).join(' · '))
      : (duration ? c.faint(duration) : '');
  const inner = TuiRenderer.blockInnerWidth(width);
  const liveLabel = streaming ? String(state?.busyLabel || '').replace(/\s+/g, ' ').trim() : '';
  const body = content
    ? renderMarkdown(content, Math.max(1, inner)).map((line) => c.muted(stripAnsi(line)))
    : [c.faint(streaming ? (liveLabel || 'menunggu model…') : '(no summary)')];
  if (body.length) body.unshift('');
  return TuiRenderer.renderBlock({
    width,
    accent: palette.accent,
    bg: TuiRenderer.colors.blockAlt,
    label,
    meta,
    bodyLines: body,
    plain: true,
    indent: 3,
  });
}

function approvalBadge(status, pending = 'waiting for approval', approved = 'applied', denied = 'rejected') {
  if (status === 'pending') return c.warn(`${glyphs.dot} ${pending}`);
  if (status === 'denied') return c.error(`${glyphs.fail} ${denied}`);
  return c.success(`${glyphs.ok} ${approved}`);
}

function renderDiffCard(message) {
  const diff = message.diff;
  const approval = message.approval || {};
  const status = approval.status || 'approved';
  const selected = new Set(approval.selected || diff.hunks.map((hunk) => hunk.index));
  const lines = [
    `${approvalBadge(status)} ${c.faint(`+${diff.added} · -${diff.removed}`)}`,
  ];
  let shown = 0;
  let hidden = 0;
  let hunkCount = 0;
  for (const hunk of diff.hunks) {
    if (hunkCount >= MAX_DIFF_HUNKS || shown >= MAX_DIFF_CARD_LINES) {
      hidden += hunk.lines.length;
      continue;
    }
    hunkCount += 1;
    const isSelected = selected.has(hunk.index);
    const active = approval.index === hunk.index;
    const marker = isSelected ? c.success(glyphs.ok) : c.faint('·');
    const label = active ? c.inverseText(` hunk ${hunk.index + 1} `) : c.brand(`hunk ${hunk.index + 1}`);
    lines.push(`${marker} ${label} ${c.faint(`-${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines}`)}`);
    for (const line of hunk.lines) {
      if (shown >= MAX_DIFF_CARD_LINES) {
        hidden += 1;
        continue;
      }
      const text = clipRenderLine(line.text, MAX_DIFF_LINE_CHARS);
      if (line.type === '+') lines.push(c.diffAdded(`+${text}`));
      else if (line.type === '-') lines.push(c.diffRemoved(`-${text}`));
      else lines.push(c.diffContext(` ${text}`));
      shown += 1;
    }
    lines.push('');
  }
  if (hidden) lines.push(c.faint(`… ${hidden} diff lines hidden`));
  if (status === 'pending') lines.push(c.faint('select hunks in the popup · Enter apply · r reject'));
  return lines;
}

function renderPlanReviewCard(message) {
  const approval = message.approval || {};
  const status = approval.status || 'pending';
  const steps = Array.isArray(message.steps) ? message.steps : [];
  const shown = steps.slice(0, 80);
  const lines = [
    `${approvalBadge(status, 'waiting for approval', 'approved', 'rejected')} ${c.faint(`${steps.length} steps`)}`,
    '',
    ...shown.map((step, index) => `${c.brand(String(index + 1).padStart(2, '0'))} ${c.text(clipRenderLine(step))}`),
  ];
  if (steps.length > shown.length) lines.push(c.faint(`… ${steps.length - shown.length} more steps`));
  lines.push('', c.faint(status === 'pending' ? 'approve in popup · a build · r reject' : status === 'approved' ? 'approved · build dimulai' : 'rencana rejected'));
  return lines;
}

function renderApprovalCard(message) {
  const approval = message.approval || {};
  const status = approval.status || 'approved';
  const lines = [`${approvalBadge(status, 'waiting for permission', 'allowed', 'rejected')} ${c.faint(message.risk || 'write')}`];
  if (message.content) lines.push(c.faint(clipRenderLine(message.content)));
  if (message.description) lines.push(c.muted(clipRenderLine(message.description)));
  if (status === 'pending') lines.push(c.faint(message.risk === 'outside' ? 'select in the popup · y allow · n reject' : 'select in the popup · y allow · a always · n reject'));
  return lines;
}

const MAX_RENDER_CHARS = Math.max(8000, Number(process.env.EXELYN_TUI_RENDER_CHARS) || 48000);
const MAX_STREAM_RENDER_CHARS = Math.min(
  MAX_RENDER_CHARS,
  Math.max(4000, Number(process.env.EXELYN_TUI_STREAM_CHARS) || 16000)
);
const MAX_CARD_LINES = Math.max(200, Number(process.env.EXELYN_TUI_CARD_LINES) || 1200);
const MAX_CARD_LINE_CHARS = Math.max(400, Number(process.env.EXELYN_TUI_CARD_LINE_CHARS) || 4000);
const MAX_DIFF_CARD_LINES = Math.max(40, Number(process.env.EXELYN_TUI_DIFF_LINES) || 400);
const MAX_DIFF_HUNKS = Math.max(4, Number(process.env.EXELYN_TUI_DIFF_HUNKS) || 80);
const MAX_DIFF_LINE_CHARS = Math.max(200, Number(process.env.EXELYN_TUI_DIFF_LINE_CHARS) || 2000);
const MAX_OVERLAY_LINES = Math.max(200, Number(process.env.EXELYN_TUI_OVERLAY_LINES) || 2000);
const MAX_OVERLAY_LINE_CHARS = Math.max(400, Number(process.env.EXELYN_TUI_OVERLAY_LINE_CHARS) || 4000);

function clipRenderLine(value, limit = MAX_CARD_LINE_CHARS) {
  const text = String(value == null ? '' : value);
  return text.length > limit ? truncateAnsi(text, limit, '…') : text;
}

function boundedLines(lines, limit = MAX_CARD_LINES, label = 'baris') {
  const list = Array.isArray(lines) ? lines : [];
  if (list.length <= limit) return list;
  return [...list.slice(0, limit), c.faint(`… ${list.length - limit} more ${label}`)];
}

function boundedRenderText(value, streaming) {
  const text = String(value == null ? '' : value);
  const limit = streaming ? MAX_STREAM_RENDER_CHARS : MAX_RENDER_CHARS;
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  if (streaming) {
    let tail = text.slice(-limit);
    const firstNewline = tail.indexOf('\n');
    if (firstNewline >= 0) tail = tail.slice(firstNewline + 1);
    const fences = (tail.match(/^\s*```/gm) || []).length;
    if (fences % 2 === 1) tail = `\`\`\`\n${tail}`;
    return `… (${text.length - limit} initial characters hidden)\n${tail}`;
  }
  return `${text.slice(0, half)}\n… (${text.length - limit} karakter dipotong)\n${text.slice(-half)}`;
}

function renderMessage(message, width, state) {
  if (message.role === 'tool') return TuiRenderer.renderToolCard(message, width, state);
  if (message.guardrailBase || message.internal) return [];
  if (message.role === 'system' && /^(Guardrail:|Judge menolak jawaban|LSP diagnostics)/.test(String(message.content || ''))) return [];

  const status = state.status || {};
  const innerWidth = TuiRenderer.blockInnerWidth(width);
  const time = message.ts ? formatTime(message.ts) : '';
  const displayContent = ['assistant', 'user', 'system', 'error', 'blocked', 'plan', 'diff', 'plan-review'].includes(message.role)
    ? stripSystemPromptLeak(boundedRenderText(message.content || '', message.streaming))
    : message.content;
  let bodyLines;

  if (message.role === 'thinking') {
    if (state.showThinking === false && !message.draft) return [];
    return renderThinking(message, width, state);
  }

  if (message.role === 'activity') {
    const lines = Array.isArray(message.lines) && message.lines.length
      ? message.lines
      : String(displayContent || '').split('\n');
    bodyLines = lines.filter(Boolean).map((line) => c.muted(line));
  } else if (message.role === 'assistant' || message.role === 'plan') {
    bodyLines = renderMarkdown(displayContent || '', innerWidth);
  } else if (message.role === 'diff') {
    bodyLines = message.diff
      ? renderDiffCard(message)
      : boundedLines(String(displayContent || '').split('\n'), MAX_DIFF_CARD_LINES).map((line) => {
        const text = clipRenderLine(line, MAX_DIFF_LINE_CHARS);
        if (text.startsWith('+++') || text.startsWith('---')) return c.diffContext(text);
        if (text.startsWith('@@')) return c.diffContext(text);
        if (text.startsWith('+')) return c.diffAdded(text);
        if (text.startsWith('-')) return c.diffRemoved(text);
        return c.syntaxPunctuation(text);
      });
  } else if (message.role === 'approval') {
    bodyLines = renderApprovalCard(message);
  } else if (message.role === 'plan-review') {
    bodyLines = renderPlanReviewCard(message);
  } else if (message.role === 'user') {
    bodyLines = wrapText(displayContent || '', innerWidth).map((line) => c.strong(line));
  } else if (message.role === 'error') {
    bodyLines = wrapText(displayContent || '', innerWidth).map((line) => c.error(line));
  } else if (message.role === 'blocked') {
    bodyLines = wrapText(displayContent || '', innerWidth).map((line) => c.warn(line));
  } else if (message.role === 'crew') {
    bodyLines = wrapText(message.content || '', innerWidth).map((line) => c.muted(line));
  } else {
    bodyLines = renderMarkdown(displayContent || '', innerWidth);
  }

  bodyLines = boundedLines(bodyLines);

  if (message.streaming && state.busy) {
    const cursor = state.spinner % 2 === 0 ? '▌' : ' ';
    if (bodyLines.length === 0) bodyLines.push(cursor);
    else bodyLines[bodyLines.length - 1] += c.brand(cursor);
  }

  let accent = TuiRenderer.colors.aiAccent;
  let bg = TuiRenderer.colors.blockAlt;
  let label = c.exelynBold(`${glyphs.exelyn} ${message.name || status.agentName || 'Exelyn Babu'}`);
  let meta = '';
  let bottomMeta = '';
  let plain = false;

  if (message.role === 'user') {
    accent = TuiRenderer.colors.userAccent;
    bg = TuiRenderer.colors.blockAlt;
    label = c.userBold(`${glyphs.user} You`);
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'assistant') {
    plain = true;
    accent = palette.exelyn;
    label = c.exelynBold(`${glyphs.exelyn} ${message.name || status.agentName || 'Exelyn Babu'}`);
    bottomMeta = [status.provider || 'n/a', status.model || 'default', time].filter(Boolean).join(' · ');
  } else if (message.role === 'system') {
    accent = TuiRenderer.colors.noticeAccent;
    bg = TuiRenderer.colors.notice;
    label = c.warn(`${glyphs.dot} ${message.guardrailBase ? 'GUARDRAIL' : 'system'}`);
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'error') {
    accent = TuiRenderer.colors.errorAccent;
    bg = TuiRenderer.colors.notice;
    label = c.error(`${glyphs.fail} error`);
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'blocked') {
    accent = TuiRenderer.colors.noticeAccent;
    bg = TuiRenderer.colors.notice;
    label = c.warn(`${glyphs.warn || '!'} TASK not yet completed`);
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'plan') {
    accent = palette.brandAlt;
    bg = TuiRenderer.colors.block;
    label = c.brand(`${glyphs.brand} rencana`);
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'diff') {
    accent = palette.brandAlt;
    bg = TuiRenderer.colors.blockAlt;
    label = c.brand(`${glyphs.brand} diff${message.name ? ` · ${message.name}` : ''}`);
    meta = message.summary ? c.faint(message.summary) : '';
  } else if (message.role === 'approval') {
    accent = palette.warn;
    bg = TuiRenderer.colors.notice;
    label = c.warn(`${glyphs.warn || '△'} izin${message.name ? ` · ${message.name}` : ''}`);
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'plan-review') {
    accent = palette.brandAlt;
    bg = TuiRenderer.colors.block;
    label = c.brand(`${glyphs.brand} rencana${message.name ? ` · ${message.name}` : ''}`);
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'crew') {
    accent = CREW_COLORS[message.name] || palette.crew;
    bg = TuiRenderer.colors.block;
    label = `${c.fg(accent)}${glyphs.crew} ${message.name || 'Crew'}${c.reset}`;
    meta = time ? c.faint(time) : '';
  } else if (message.role === 'activity') {
    accent = palette.info;
    bg = TuiRenderer.colors.blockAlt;
    label = c.info(`${glyphs.dot} activity`);
    meta = message.streaming ? c.faint('live') : '';
  }

  return TuiRenderer.renderBlock({ width, accent, bg, label, meta, bodyLines, bottomMeta, plain, indent: plain ? 3 : 2 });
}

const messageCache = new WeakMap();

function messageCacheKey(message, width, state) {
  const animated = Boolean(message.streaming)
    || message.role === 'thinking'
    || message.toolStatus === 'running';
  return [
    width,
    animated && state.busy ? 1 : 0,
    animated ? state.spinner % 2 : 0,
    message.role,
    message.name || '',
    message.draft ? 1 : 0,
    message.ts || 0,
    state.status?.provider || '',
    state.status?.model || '',
    state.showThinking === false ? 0 : 1,
    message.streaming ? 1 : 0,
    message.expanded ? 1 : 0,
    message.toolStatus || '',
    message.startedAt || 0,
    message.approval ? `${message.approval.status || ''}|${message.approval.index ?? -1}|${(message.approval.selected || []).join(',')}` : '',
    message.diff ? `${message.diff.added || 0}|${message.diff.removed || 0}|${(message.diff.hunks || []).length}|${String(message.diff.text || '').length}:${String(message.diff.text || '').slice(-80)}` : '',
    message.content == null ? 0 : `${String(message.content).length}:${String(message.content).slice(-80)}`,
    message.result == null ? 0 : `${String(message.result).length}:${String(message.result).slice(-80)}`,
  ].join('|');
}

function renderMessages(messages, width, state, options = {}) {
  const budget = Number(options.height) > 0
    ? Math.max(1, Number(options.height) + Number(options.scroll || 0) + 6)
    : Infinity;
  const blocks = [];
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (used >= budget) break;
    const message = messages[i];
    const key = messageCacheKey(message, width, state);
    const cached = messageCache.get(message);
    const rendered = cached && cached.key === key ? cached.lines : renderMessage(message, width, state);
    if (!cached || cached.key !== key) messageCache.set(message, { key, lines: rendered });
    if (!rendered.length) continue;
    blocks.unshift(rendered);
    used += rendered.length + 1;
  }
  const lines = [];
  for (const block of blocks) {
    if (lines.length) lines.push('');
    lines.push(...block);
  }
  return lines;
}

function chipLine(items, width) {
  const parts = [];
  let used = 0;
  for (const item of items) {
    const piece = `${c.chip(item.name)} ${c.muted(item.label)}`;
    const pieceWidth = visibleWidth(piece) + 3;
    if (parts.length > 0 && used + pieceWidth > width - 2) break;
    parts.push(piece);
    used += pieceWidth;
  }
  return `  ${parts.join('   ')}`;
}

function renderWelcome(state, width) {
  const status = state.status || {};
  const lines = [''];
  lines.push(`  ${c.brand('terminal intelligence')} ${c.faint('·')} ${c.muted('crew multi-agent')} ${c.faint('·')} ${c.muted('memory')} ${c.faint('·')} ${c.muted('dev')} ${c.faint('·')} ${c.muted(status.provider || 'provider')}`);
  lines.push('');
  const workspace = status.workspace || process.cwd();
  const tools = status.toolCount || 0;
  lines.push(`  ${c.faint('workspace')} ${c.muted(ellipsizeMiddle(workspace, Math.max(16, width - 14)))}`);
  if (width >= 48 && status.exGraph && status.exGraph.nodes) {
    const graph = status.exGraph;
    lines.push(`  ${c.faint('ex-graph')} ${c.text(`${graph.nodes} nodes`)} ${c.faint('·')} ${c.text(`${graph.edges} edges`)} ${c.faint('·')} ${graph.state === 'indexing' ? c.warn('indexing') : c.success('synced')}`);
  }
  if (width >= 48 && status.project) {
    lines.push(`  ${c.faint('project')} ${c.text(status.project.id)} ${c.faint('·')} ${c.text(String(status.project.folders?.length || 0))} ${c.muted('folder')}`);
  }
  lines.push(
    `  ${c.faint('agent')} ${c.success('ready')} ${c.faint('·')} ${c.text(String(tools))} ${c.muted('tools')} ${c.faint('·')} ${c.text(String(status.context?.percent ?? 0) + '%')} ${c.muted('context')} ${c.faint('·')} ${status.approvalMode === 'full' ? c.error('full access') : status.autoApprove ? c.warn('auto') : c.muted('manual approval')}`
  );
  lines.push('');
  lines.push(
    chipLine(
      [
        { name: '/plan', label: 'plan first' },
        { name: '/todos', label: 'todo agent' },
        { name: '/help', label: 'all commands' },
        { name: '/settings', label: 'provider & model' },
      ],
      width
    )
  );
  lines.push('');
  if (width >= 64) {
    lines.push(
      `  ${c.faint('Ctrl+K')} ${c.muted('palette')}   ${c.faint('Ctrl+T')} ${c.muted('chat / crew')}   ${c.faint('Ctrl+O')} ${c.muted('tool output')}   ${c.faint('/exit')} ${c.muted('keluar')}`
    );
  } else {
    lines.push(`  ${c.faint('Ctrl+K')} ${c.muted('palette')}   ${c.faint('/help')} ${c.muted('perintah')}`);
  }
  return lines;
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
      line++;
      col = 0;
    } else {
      const charWidth = require('./text').charWidth(char);
      if (col + charWidth > safeWidth) {
        lines.push('');
        line++;
        col = 0;
      }
      lines[line] += char;
      col += charWidth;
    }
    index += 1;
  }
  if (index === cursorIndex) {
    cursorLine = line;
    cursorCol = col;
  }
  if (cursorCol >= safeWidth) {
    cursorCol = 0;
    cursorLine += 1;
    if (cursorLine >= lines.length) lines.push('');
  }

  return { lines, cursorLine, cursorCol };
}

function inputMatches(state) {
  const text = state.input?.text || '';
  if (!text.startsWith('/') || text.includes(' ')) return [];
  const query = text.slice(1).toLowerCase();
  const commands = state.commandList || [];
  return commands
    .filter((command) => command.name.startsWith(query) || (command.aliases || []).some((alias) => alias.startsWith(query)))
    .slice(0, 6);
}

function renderInput(state, width, maxContentLines) {
  const busy = state.busy;
  const label = state.mode === 'crew' ? 'message · crew' : 'message';
  const spinner = glyphs.spinner[state.spinner % glyphs.spinner.length];
  const labelText = busy ? `${spinner} ${state.busyLabel || 'bekerja…'}` : label;

  const innerWidth = Math.max(1, width - 6);
  const text = state.input?.text || '';
  const cursorIndex = state.input?.cursor ?? text.length;
  const layout = layoutInput(text, cursorIndex, innerWidth);
  const total = layout.lines.length;
  const visibleLimit = Math.max(1, Math.min(total, Number(maxContentLines) || total));
  const offset = total > visibleLimit
    ? clamp(layout.cursorLine - visibleLimit + 1, 0, total - visibleLimit)
    : 0;
  const visible = layout.lines.slice(offset, offset + visibleLimit);
  const cursorLine = layout.cursorLine - offset;
  const scrollHint = total > visibleLimit ? ` · ${layout.cursorLine + 1}/${total}` : '';

  const borderColor = state.mode === 'crew' ? palette.brandAlt : palette.borderBright;
  const topLabel = ` ${labelText}${scrollHint} `;
  const top = `${c.fg(borderColor)}${glyphs.top}${glyphs.line}${c.reset}${c.muted(topLabel)}${c.fg(borderColor)}${glyphs.line.repeat(Math.max(0, width - visibleWidth(topLabel) - 3))}${glyphs.cornerTopRight}${c.reset}`;
  const placeholder = busy ? 'Exelyn is working…' : state.mode === 'crew' ? 'Write a task for the crew…' : 'Write a message…';
  const content = [];

  for (let i = 0; i < visible.length; i++) {
    const raw = visible[i];
    const shown = raw === '' && offset === 0 && i === 0 && !text ? c.faint(placeholder) : raw;
    const prompt = offset === 0 && i === 0 ? c.user(glyphs.user) : ' ';
    const padded = padAnsi(shown, innerWidth);
    content.push(`${c.fg(borderColor)}${glyphs.bar}${c.reset} ${prompt} ${fit(padded, innerWidth)} ${c.fg(borderColor)}${glyphs.bar}${c.reset}`);
  }

  const bottom = `${c.fg(borderColor)}${glyphs.bottom}${glyphs.line.repeat(Math.max(0, width - 2))}${glyphs.cornerBottomRight}${c.reset}`;
  const cursor = {
    visible: !busy && !state.approvalDock && state.screen === 'chat',
    row: 0,
    col: 4 + layout.cursorCol,
  };
  return { lines: [top, ...content, bottom], cursor, cursorLine, innerWidth, totalLines: total, scroll: offset };
}

function renderStatus(state, width) {
  const status = state.status || {};
  const spinner = glyphs.spinner[state.spinner % glyphs.spinner.length];
  let left;
  if (state.busy) {
    const steps = (state.steps || []).map((step) => {
      const mark = step.status === 'done' ? c.success(glyphs.ok) : step.status === 'failed' ? c.error(glyphs.fail) : c.brand(glyphs.dot);
      return `${mark} ${c.muted(step.role)}`;
    });
    const stepText = steps.length ? `  ${steps.join(c.faint(` ${glyphs.arrow} `))}` : '';
    left = `${c.brand(spinner)} ${c.muted(state.busyLabel || 'bekerja…')}${stepText}`;
  } else if (state.toast && state.toast.until > Date.now()) {
    const kind = state.toast.kind || 'info';
    const color = kind === 'error' ? c.error : kind === 'success' ? c.success : kind === 'warn' ? c.warn : c.brand;
    left = `${color(glyphs.dot)} ${c.text(state.toast.text)}`;
  } else {
    const matches = inputMatches(state);
    if (matches.length > 0) {
      left = `${c.faint('tab')} ${matches.map((match) => c.brand(`/${match.name}`)).join(' ')}`;
    } else if (width < 30) {
      left = `${c.key('^K')} ${c.muted('palette')}`;
    } else if (width < 52) {
      left = `${c.key('^K')} ${c.muted('palette')}  ${c.key('/help')}`;
    } else if (width < 112) {
      left = `${c.key('^K')} ${c.muted('palette')}  ${c.key('^T')} ${c.muted('mode')}  ${c.key('^O')} ${c.muted('tool')}  ${c.key('/help')} ${c.muted('perintah')}`;
    } else {
      left = `${c.key('^K')} ${c.muted('palette')}   ${c.key('↑↓')} ${c.muted('scroll')}   ${c.key('^L')} ${c.muted('bersihkan')}   ${c.key('^T')} ${c.muted('mode')}   ${c.key('^O')} ${c.muted('tool')}   ${c.key('/help')} ${c.muted('perintah')}`;
    }
  }

  const scroll = state.scroll > 0 ? `${c.faint('↑')} ${c.text(String(state.scroll))} ` : '';
  const elapsed = state.elapsed ? `${c.faint('⏱')} ${c.text(`${state.elapsed}s`)} ` : '';
  const ctx = status.context ? `${c.faint('ctx')} ${c.text(`${status.context.percent}%`)}` : '';
  const todo = (status.todos || []).length
    ? `${c.faint('todo')} ${c.text(`${status.todos.filter((item) => item.status === 'done').length}/${status.todos.length}`)}`
    : '';
  const plan = status.planMode ? `${c.warn('plan')}` : '';
  const queue = status.queueCount ? `${c.faint('queue')} ${c.text(String(status.queueCount))}` : '';
  const offline = status.offline ? c.warn('offline') : '';
  const graph = status.exGraph;
  const graphChip = graph && graph.nodes
    ? `${c.faint('⬡')} ${graph.state === 'indexing' ? c.warn('indexing') : c.text(`${graph.nodes}n/${graph.edges}e`)}`
    : '';
  const right = width < 60
    ? `${scroll}${elapsed}${plan ? `${plan} ` : ''}${queue ? `${queue} ` : ''}${offline ? `${offline} ` : ''}${c.faint('mem')} ${c.text(String(status.memory?.short ?? 0))}`
    : `${scroll}${elapsed}${c.faint('mem')} ${c.text(String(status.memory?.short ?? 0))} ${c.faint('·')} ${c.faint('skills')} ${c.text(String(status.memory?.skills ?? 0))}${ctx ? ` ${c.faint('·')} ${ctx}` : ''}${todo ? ` ${c.faint('·')} ${todo}` : ''}${plan ? ` ${c.faint('·')} ${plan}` : ''}${graphChip ? ` ${c.faint('·')} ${graphChip}` : ''}${queue ? ` ${c.faint('·')} ${queue}` : ''}${offline ? ` ${c.faint('·')} ${offline}` : ''}`;
  return lineWithBg(compose(left, right, width), width, palette.surface);
}

function overlayBox(state, width, height) {
  const overlay = state.overlay;
  if (!overlay) return { lines: [], cursor: { visible: false } };
  const boxWidth = Math.max(12, Math.min(overlay.width || 96, width - 2));
  const innerWidth = Math.max(1, boxWidth - 4);
  const maxHeight = Math.max(8, height - 2);
  const content = [];
  let selectedContentIndex = -1;

  if (overlay.type === 'palette') {
    content.push(`${c.user(glyphs.user)} ${c.strong(overlay.query || '')}`);
    content.push('');
    const items = overlay.items || [];
    if (items.length === 0) content.push(c.faint('  no matching commands'));
    items.slice(0, MAX_OVERLAY_LINES).forEach((item, index) => {
      const selected = index === overlay.index;
      const label = selected ? `${c.inverseText(` ${item.name} `)}` : ` ${c.brand(item.name)} `;
      const description = truncateAnsi(item.description || '', Math.max(1, innerWidth - visibleWidth(item.name) - 3));
      content.push(`${selected ? c.brand('▸') : ' '} ${label} ${c.muted(description)}`);
    });
    if (items.length > MAX_OVERLAY_LINES) content.push(c.faint(`… ${items.length - MAX_OVERLAY_LINES} more items`));
  } else if (overlay.type === 'model-picker') {
    const items = overlay.items || [];
    const query = String(overlay.query || '').trim().toLowerCase();
    const filtered = query
      ? items.filter((item) => `${item.label || ''} ${item.provider || ''} ${item.description || ''}`.toLowerCase().includes(query))
      : items;
    content.push(`${c.faint('search')} ${overlay.searchMode ? c.text(overlay.query || '') : c.faint('press / to search')}`);
    content.push('');
    const pushModel = (item, index) => {
      const selected = index === overlay.index;
      const badge = item.free ? c.success('FREE') : c.warn('PAID');
      const label = selected ? c.inverseText(` ${item.label} `) : c.text(item.label);
      const description = item.description
        ? c.muted(`  ${truncateAnsi(item.description, Math.max(1, innerWidth - visibleWidth(item.label) - 8))}`)
        : '';
      content.push(`${selected ? c.brand(glyphs.arrow) : ' '} ${label} ${badge}${description}`);
      if (selected) selectedContentIndex = content.length - 1;
    };
    const free = filtered.filter((item) => item.free);
    const paid = filtered.filter((item) => !item.free);
    if (free.length) {
      content.push(c.success('FREE MODELS'));
      filtered.forEach((item, index) => { if (item.free) pushModel(item, index); });
    }
    if (paid.length) {
      content.push(c.warn('PAID MODELS (BERBAYAR)'));
      filtered.forEach((item, index) => { if (!item.free) pushModel(item, index); });
    }
    if (!filtered.length) content.push(c.faint('  no matching models'));
  } else if (overlay.body) {
    const body = Array.isArray(overlay.body) ? overlay.body : [];
    let index = 0;
    for (; index < body.length && content.length < MAX_OVERLAY_LINES; index++) {
      const line = clipRenderLine(body[index], MAX_OVERLAY_LINE_CHARS);
      if (visibleWidth(line) <= innerWidth) content.push(line);
      else content.push(...wrapStyledLine(line, innerWidth).slice(0, MAX_OVERLAY_LINES - content.length));
    }
    if (index < body.length) content.push(c.faint(`… ${body.length - index} more lines`));
  } else if (overlay.items) {
    const items = overlay.items;
    if (!items.length) content.push(c.faint('  no options'));
    items.slice(0, MAX_OVERLAY_LINES).forEach((item, index) => {
      const selected = index === overlay.index;
      const marker = item.active ? c.success(glyphs.dot) : selected ? c.brand(glyphs.arrow) : ' ';
      const label = selected ? c.inverseText(` ${item.label} `) : c.text(item.label);
      const description = item.description ? c.muted(`  ${truncateAnsi(item.description, Math.max(1, innerWidth - visibleWidth(item.label) - 4))}`) : '';
      content.push(`${marker} ${label}${description}`);
    });
    if (items.length > MAX_OVERLAY_LINES) content.push(c.faint(`… ${items.length - MAX_OVERLAY_LINES} more items`));
  }

  const title = overlay.title || 'Panel';
  const footer = overlay.footer || 'esc close';
  const innerHeight = Math.min(maxHeight - 4, Math.max(1, content.length));
  let scroll = clamp(overlay.scroll || 0, 0, Math.max(0, content.length - innerHeight));
  if (overlay.type === 'model-picker' && selectedContentIndex >= 0) {
    if (selectedContentIndex < scroll) scroll = selectedContentIndex;
    if (selectedContentIndex >= scroll + innerHeight) scroll = selectedContentIndex - innerHeight + 1;
  } else if (overlay.items && overlay.items.length > 0) {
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

function centerLine(line, width) {
  return ' '.repeat(Math.max(0, Math.floor((width - visibleWidth(line)) / 2))) + line;
}

function renderPersistentBanner(state, width, height) {
  const status = state.status || {};
  const options = { version: status.version || '', provider: status.provider || '' };
  const lines = width >= 50 && height >= 18
    ? renderBanner(width, options)
    : compactBanner(options);
  return lines.map((line) => centerLine(line, width));
}

function approvalActions(pending) {
  if (!pending) return [];
  if (pending.kind === 'plan') {
    return [
      { id: 'approve', label: 'Approve rencana', hint: 'start build' },
      { id: 'reject', label: 'Reject', hint: 'cancel' },
    ];
  }
  if (pending.kind === 'diff') {
    const hunks = pending.request?.diff?.hunks || [];
    const selected = pending.message?.approval?.selected || [];
    return [
      { id: 'apply', label: 'Apply', hint: `${selected.length}/${hunks.length} hunk` },
      { id: 'all', label: 'Select all', hint: 'mark every hunk' },
      { id: 'reject', label: 'Reject', hint: 'cancel' },
    ];
  }
  const actions = [{ id: 'approve', label: 'Allow', hint: 'run the tool' }];
  if (pending.request?.risk !== 'outside') actions.push({ id: 'always', label: 'always allow', hint: 'mode automatically' });
  actions.push({ id: 'reject', label: 'Reject', hint: 'cancel' });
  return actions;
}

function renderApprovalPopup(state, width, bodyHeight) {
  const pending = state.approvalDock;
  if (!pending) return [];
  const actions = approvalActions(pending);
  if (!actions.length) return [];
  if (bodyHeight < 5) {
    const line = `${c.warn('△')} ${c.strong('Persetujuan')} ${c.faint(pending.request?.risk === 'outside' ? 'y/n' : 'y/a/n')}`;
    return [' '.repeat(Math.max(0, Math.floor((width - visibleWidth(line)) / 2))) + line];
  }
  const compact = width < 58 || bodyHeight < 11;
  const boxWidth = Math.max(18, Math.min(width - 2, compact ? 46 : 58));
  const innerWidth = boxWidth - 4;
  const selectedIndex = clamp(Number(pending.actionIndex) || 0, 0, actions.length - 1);
  const plan = pending.kind === 'plan';
  const diff = pending.kind === 'diff';
  const request = pending.request || {};
  const hunks = request.diff?.hunks || [];
  const selected = pending.message?.approval?.selected || [];
  const title = plan ? 'Plan ready' : diff ? 'Review changes' : 'Tool approval';
  const badge = plan
    ? `${(pending.pending?.steps || []).length} langkah`
    : diff
      ? `+${request.diff?.added || 0} · -${request.diff?.removed || 0}`
      : `${request.tool || 'tool'} · ${request.risk || 'write'}`;

  const rows = [];
  rows.push(`${plan ? c.brandAlt('◇') : diff ? c.info('◆') : c.warn('△')} ${c.strong(badge)}`);

  if (!compact) {
    const detail = plan
      ? pending.pending?.task || 'Rencana siap run.'
      : diff
        ? `hunk ${clamp((pending.message?.approval?.index || 0) + 1, 1, Math.max(1, hunks.length))}/${Math.max(1, hunks.length)} · ${selected.length} selected`
        : pending.message?.description || request.description || 'This tool can modify files or run commands.';
    for (const line of wrapText(detail, innerWidth).slice(0, 2)) rows.push(c.muted(line));
    if (!plan && !diff && pending.message?.content) {
      rows.push(c.faint(truncateAnsi(String(pending.message.content).replace(/\s+/g, ' '), innerWidth)));
    }
  }

  rows.push('');
  const labelWidth = Math.max(...actions.map((action) => visibleWidth(action.label)));
  actions.forEach((action, index) => {
    const active = index === selectedIndex;
    const marker = active ? c.brand('›') : ' ';
    const padding = ' '.repeat(Math.max(0, labelWidth - visibleWidth(action.label)));
    const label = active ? c.inverseText(` ${action.label}${padding} `) : c.text(action.label + padding);
    const hintWidth = Math.max(0, innerWidth - labelWidth - 7);
    const hint = hintWidth > 2 ? c.faint(`· ${truncateAnsi(action.hint, hintWidth)}`) : '';
    rows.push(`${marker} ${label}${hint ? ` ${hint}` : ''}`);
  });
  if (!compact) rows.push('', c.faint('↑↓ select · Enter confirm · Esc cancel'));

  const maxRows = Math.max(1, bodyHeight - 3);
  if (rows.length > maxRows) rows.length = maxRows;

  const titleText = ` ${title} `;
  const top = `${c.border(glyphs.top)}${c.border(glyphs.line)}${c.brandBold(titleText)}${c.border(glyphs.line.repeat(Math.max(0, boxWidth - visibleWidth(titleText) - 3)))}${c.border(glyphs.cornerTopRight)}`;
  const box = [top];
  for (const row of rows) {
    box.push(`${c.border(glyphs.bar)} ${padAnsi(fit(row, innerWidth), innerWidth)} ${c.border(glyphs.bar)}`);
  }
  box.push(`${c.border(glyphs.bottom)}${c.border(glyphs.line.repeat(Math.max(0, boxWidth - 2)))}${c.border(glyphs.cornerBottomRight)}`);

  const left = Math.max(0, Math.floor((width - boxWidth) / 2));
  return box.map((line) => ' '.repeat(left) + lineWithBg(line, boxWidth, palette.surfaceRaised));
}

function renderFrame(state, size) {
  const width = Math.max(20, size.cols || 80);
  const height = Math.max(10, size.rows || 24);
  const compact = width < 100;
  const banner = renderPersistentBanner(state, width, height);
  const bannerRule = banner.length > 1;
  const top = banner.length + (bannerRule ? 1 : 0);
  const header = renderHeader(state, width, compact);
  const maxInputContent = Math.max(1, Math.min(12, height - top - header.length - 5));
  const input = renderInput(state, width, maxInputContent);
  const status = renderStatus(state, width);
  const inputHeight = input.lines.length;
  const bodyTop = top + header.length + 1; // banner + header + rule
  const bodyBottom = height - 1 - inputHeight; // exclusive
  const bodyHeight = Math.max(1, bodyBottom - bodyTop);

  const lines = new Array(height).fill('');
  for (let i = 0; i < banner.length && i < height; i++) lines[i] = banner[i];
  if (bannerRule && banner.length < height) lines[banner.length] = rule(width);
  for (let i = 0; i < header.length && top + i < height; i++) lines[top + i] = header[i];
  if (top + header.length < height) lines[top + header.length] = rule(width);

  const sidebarWidth = !compact && width >= 104 ? 28 : 0;
  const bodyWidth = sidebarWidth ? width - sidebarWidth - 1 : width;
  let bodyLines;
  if (state.messages.length === 0) {
    bodyLines = renderWelcome(state, Math.max(20, bodyWidth - 4));
  } else {
    bodyLines = renderMessages(state.messages, bodyWidth, state, { height: bodyHeight, scroll: state.scroll });
  }

  const maxScroll = Math.max(0, bodyLines.length - bodyHeight);
  const scroll = clamp(state.scroll || 0, 0, maxScroll);
  const start = state.messages.length === 0 ? 0 : Math.max(0, bodyLines.length - bodyHeight - scroll);
  const visibleBody = bodyLines.slice(start, start + bodyHeight);

  const topPad = 0;
  if (sidebarWidth) {
    const sidebar = renderSidebar(state, sidebarWidth - 2, bodyHeight);
    for (let i = 0; i < bodyHeight; i++) {
      const bodyLine = visibleBody[i - topPad] || '';
      const sideLine = padAnsi(sidebar[i] || '', sidebarWidth - 2);
      lines[bodyTop + i] = `${sideLine} ${c.border(glyphs.bar)} ${fit(bodyLine, bodyWidth)}`;
    }
  } else {
    for (let i = 0; i < bodyHeight; i++) {
      lines[bodyTop + i] = fit(visibleBody[i - topPad] || '', bodyWidth);
    }
  }

  if (state.approvalDock) {
    const popup = renderApprovalPopup(state, width, bodyHeight);
    const popupTop = bodyTop + Math.max(0, bodyHeight - popup.length - 1);
    for (let i = 0; i < popup.length; i++) {
      if (popupTop + i < bodyBottom) lines[popupTop + i] = fit(popup[i], width);
    }
  }
  const inputTop = bodyBottom;
  for (let i = 0; i < input.lines.length; i++) {
    if (inputTop + i >= 0 && inputTop + i < height - 1) lines[inputTop + i] = input.lines[i];
  }
  lines[height - 1] = status;

  let cursor = input.cursor;
  if (cursor.visible) {
    const contentRows = Math.max(0, input.lines.length - 2);
    const relative = clamp(input.cursorLine, 0, Math.max(0, contentRows - 1));
    cursor.row = clamp(inputTop + 1 + relative, 0, height - 2);
    cursor.col = clamp(cursor.col, 4, Math.max(4, width - 2));
  }

  if (state.overlay) {
    const overlay = overlayBox(state, width, bodyHeight);
    for (let i = 0; i < bodyHeight; i++) {
      if (overlay.lines[i] !== undefined) lines[bodyTop + i] = fit(overlay.lines[i], width);
    }
    if (overlay.cursor.visible) {
      cursor = overlay.cursor;
      cursor.row += bodyTop;
    } else {
      cursor = { visible: false };
    }
  }

  const safeLines = lines.map((line) => fit(line || '', width));
  return { lines: safeLines, cursor };
}

module.exports = {
  renderFrame,
  renderMarkdown,
  renderWelcome,
  renderHeader,
  renderInput,
  approvalActions,
  renderApprovalPopup,
  renderStatus,
  layoutInput,
  compose,
};
