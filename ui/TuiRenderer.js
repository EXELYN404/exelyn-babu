'use strict';

const { c, palette, glyphs, lineWithBg } = require('../tui/theme');
const { highlightCodeLine, detectLanguage } = require('./syntax');
const {
  visibleWidth,
  truncateAnsi,
  padAnsi,
  wrapText,
  stripAnsi,
} = require('../tui/text');

const ACCENT = '┃';
const MAX_BLOCK_LINES = Math.max(200, Number(process.env.EXELYN_TUI_BLOCK_LINES) || 2000);
const MAX_BLOCK_LINE_CHARS = Math.max(400, Number(process.env.EXELYN_TUI_BLOCK_LINE_CHARS) || 4000);

// The TUI uses 256-color ANSI so it survives older Termux terminals while
// still giving each block a distinct surface. The surfaces and accents follow
// the Axo mascot: slate body, teal gills, amber check badge, terminal lights.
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

function renderPlainBlock(options) {
  const {
    width,
    indent = 3,
    label = '',
    meta = '',
    bodyLines = [],
    bottomMeta = '',
  } = options;
  const inner = Math.max(1, width - indent);
  const prefix = ' '.repeat(Math.max(0, indent));
  const lines = [];
  if (label || meta) lines.push(`${prefix}${meta ? compose(label, meta, inner) : label}`);
  const body = Array.isArray(bodyLines) ? bodyLines : [];
  for (let index = 0; index < body.length; index += 1) {
    if (lines.length >= MAX_BLOCK_LINES) {
      lines.push(`${prefix}${c.faint(`… ${body.length - index} more lines`)}`);
      break;
    }
    const raw = String(body[index] == null ? '' : body[index]);
    const bounded = raw.length > MAX_BLOCK_LINE_CHARS ? truncateAnsi(raw, MAX_BLOCK_LINE_CHARS, '…') : raw;
    for (const line of wrapStyled(bounded, inner)) {
      if (lines.length >= MAX_BLOCK_LINES) break;
      lines.push(`${prefix}${line}`);
    }
  }
  if (bottomMeta) lines.push(`${prefix}${c.faint(String(bottomMeta).slice(0, MAX_BLOCK_LINE_CHARS))}`);
  return lines;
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
    plain = false,
    indent = 3,
  } = options;
  if (plain) return renderPlainBlock({ width, indent, label, meta, bodyLines, bottomMeta });
  const inner = blockInnerWidth(width);
  const lines = [];
  if (label || meta) lines.push(blockLine(meta ? compose(label, meta, inner) : label, width, bg, accent));
  const body = Array.isArray(bodyLines) ? bodyLines : [];
  for (let index = 0; index < body.length; index += 1) {
    if (lines.length >= MAX_BLOCK_LINES) {
      lines.push(blockLine(c.faint(`… ${body.length - index} more lines`), width, bg, accent));
      break;
    }
    const raw = String(body[index] == null ? '' : body[index]);
    const bounded = raw.length > MAX_BLOCK_LINE_CHARS ? truncateAnsi(raw, MAX_BLOCK_LINE_CHARS, '…') : raw;
    for (const line of wrapStyled(bounded, inner)) {
      if (lines.length >= MAX_BLOCK_LINES) break;
      lines.push(blockLine(line, width, bg, accent));
    }
  }
  if (bottomMeta) lines.push(blockLine(c.faint(String(bottomMeta).slice(0, MAX_BLOCK_LINE_CHARS)), width, bg, accent));
  return lines;
}

function compactArgs(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return '';
  if (text.length > 20000) return text.slice(0, 20000).replace(/\s+/g, ' ');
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

function toolArgs(message) {
  if (message && message.toolArgs && typeof message.toolArgs === 'object') return message.toolArgs;
  const raw = message && message.content;
  if (raw && typeof raw === 'object') return raw;
  if (String(raw == null ? '' : raw).length > 20000) return {};
  try {
    const parsed = JSON.parse(String(raw == null ? '' : raw));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function argValue(args, ...keys) {
  for (const key of keys) {
    const value = args && args[key];
    if (value !== undefined && value !== null && String(value).trim() !== '') return value;
  }
  return '';
}

const MAX_AS_TEXT = 20000;

function asText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value.length > MAX_AS_TEXT ? `${value.slice(0, MAX_AS_TEXT)}…` : value;
  try {
    const text = JSON.stringify(value, null, 2);
    return text.length > MAX_AS_TEXT ? `${text.slice(0, MAX_AS_TEXT)}…` : text;
  } catch {
    return String(value).slice(0, MAX_AS_TEXT);
  }
}

function firstLines(text, maxLines) {
  const source = String(text == null ? '' : text).replace(/\r/g, '');
  const limit = Math.max(1, maxLines);
  const rows = [];
  let cursor = 0;
  while (rows.length < limit) {
    const end = source.indexOf('\n', cursor);
    if (end === -1) {
      rows.push(source.slice(cursor));
      cursor = source.length;
      break;
    }
    rows.push(source.slice(cursor, end));
    cursor = end + 1;
  }
  return { rows, truncated: cursor < source.length };
}

function pushTextLines(lines, text, width, maxLines, color, numbered = false, lang = '') {
  const { rows, truncated } = firstLines(text, maxLines);
  const numberWidth = String(Math.max(rows.length, 1)).length;
  for (let index = 0; index < rows.length; index += 1) {
    const prefix = numbered
      ? `${c.faint(String(index + 1).padStart(numberWidth))} ${c.faint(glyphs.bar)} `
      : '';
    const available = Math.max(8, width - visibleWidth(prefix));
    const wrapped = wrapText(stripAnsi(rows[index]), available, { preserveWhitespace: true });
    for (const chunk of (wrapped.length ? wrapped : [''])) {
      lines.push(`${prefix}${lang ? highlightCodeLine(chunk, lang) : color(chunk)}`);
    }
  }
  if (truncated) lines.push(c.faint('… output truncated'));
}

function pushDiffLines(lines, text, marker, width, maxLines, color, lang = '') {
  const { rows } = firstLines(text, maxLines);
  for (const row of rows) {
    const prefix = `${color(marker)} `;
    const available = Math.max(8, width - visibleWidth(prefix));
    const wrapped = wrapText(stripAnsi(row), available, { preserveWhitespace: true });
    for (const chunk of (wrapped.length ? wrapped : [''])) {
      lines.push(`${prefix}${lang ? highlightCodeLine(chunk, lang) : color(chunk)}`);
    }
  }
}

// EX-Graph cards stay one glance wide: the query, the counts, and the few
// nodes that matter. The JSON stays in the full view (Ctrl+O).
function exGraphPreview(name, args, result, width, max) {
  const lines = [];
  let data;
  try {
    data = JSON.parse(result);
  } catch {
    return lines;
  }
  const query = asText(argValue(args, 'query', 'node_id', 'source_query_or_id'));
  if (name === 'ex_graph_search') {
    lines.push(`${c.faint('query')} ${c.strong(query || '')} ${c.faint('·')} ${c.text(String(data.count ?? 0))} ${c.faint('node')}${data.graph ? ` ${c.faint(`· ${data.graph.nodes} nodes / ${data.graph.edges} edges`)}` : ''}`);
    for (const node of (data.results || []).slice(0, max)) {
      lines.push(`  ${c.brand(node.name)} ${c.faint(node.type)} ${c.faint(`· ${node.file_path}:${node.start_line}`)}`);
    }
    return lines;
  }
  if (name === 'ex_graph_neighbors') {
    const node = data.node || {};
    lines.push(`${c.strong(node.name || query)} ${c.faint(`${node.type || ''} · ${node.file_path || ''}:${node.start_line || ''}`)}`);
    if (node.signature) lines.push(c.faint(node.signature.slice(0, Math.max(20, width - 4))));
    lines.push(`${c.faint('callers')} ${c.text(String((data.callers || []).length))} ${c.faint('· dependencies')} ${c.text(String((data.dependencies || []).length))}`);
    for (const item of [...(data.callers || []), ...(data.dependencies || [])].slice(0, max)) {
      lines.push(`  ${c.muted(item.relation)} ${c.brand(item.name)} ${c.faint(`· ${item.file_path}:${item.line}`)}`);
    }
    return lines;
  }
  if (name === 'ex_graph_trace_path') {
    if (!data.found) {
      lines.push(c.faint('no path'));
      return lines;
    }
    lines.push(`${c.faint('hops')} ${c.text(String(data.hops))}`);
    for (const node of data.path || []) {
      lines.push(`  ${c.brand(node.name)} ${c.faint(`· ${node.file_path}:${node.start_line}`)}`);
    }
    return lines;
  }
  if (name === 'ex_graph_architecture_overview') {
    const stats = data.stats || {};
    lines.push(`${c.faint('files')} ${c.text(String(stats.files ?? 0))} ${c.faint('· nodes')} ${c.text(String(stats.nodes ?? 0))} ${c.faint('· edges')} ${c.text(String(stats.edges ?? 0))}`);
    for (const module of (data.modules || []).slice(0, Math.max(3, Math.floor(max / 2)))) {
      lines.push(`  ${c.brand(module.file)} ${c.faint(`· ${module.nodes} symbol`)}`);
    }
    for (const hub of (data.god_nodes || []).slice(0, Math.max(2, Math.floor(max / 2)))) {
      lines.push(`  ${c.muted('hub')} ${c.brand(hub.name)} ${c.faint(`· degree ${hub.degree}`)}`);
    }
    return lines;
  }
  return lines;
}

function previewBody(message, width, expanded) {
  const args = toolArgs(message);
  const name = String(message.name || '');
  const status = message.toolStatus || 'running';
  const result = String(message.result || '').trim();
  const max = expanded ? 200 : 18;
  const lines = [];

  if (['write_file', 'append_file', 'prepend_file', 'write_json'].includes(name)) {
    const file = asText(argValue(args, 'path', 'file', 'filename', 'target'));
    const content = asText(argValue(args, 'content', 'text', 'data', 'code'));
    if (file) lines.push(`${c.faint('file')} ${c.strong(file)}`);
    if (content) {
      lines.push(c.faint('─── kode ───'));
      pushTextLines(lines, content, width, max, c.text, true, detectLanguage(file));
    } else if (result) {
      pushTextLines(lines, result, width, max, c.muted);
    }
    return lines;
  }

  if (name === 'edit_file') {
    const file = asText(argValue(args, 'path', 'file', 'filename'));
    const oldText = asText(argValue(args, 'old', 'old_string', 'search', 'find'));
    const newText = asText(argValue(args, 'new', 'new_string', 'replacement', 'replace'));
    if (file) lines.push(`${c.faint('file')} ${c.strong(file)}`);
    if (oldText || newText) {
      lines.push(c.faint('─── diff ───'));
      const lang = detectLanguage(file);
      if (oldText) pushDiffLines(lines, oldText, '-', width, Math.max(4, Math.floor(max / 2)), c.diffRemoved, lang);
      if (newText) pushDiffLines(lines, newText, '+', width, Math.max(4, Math.floor(max / 2)), c.diffAdded, lang);
    }
    return lines;
  }

  if (name === 'run_command' || name === 'run_script') {
    const command = asText(argValue(args, 'command', 'cmd', 'script', 'shell', 'path', 'input'));
    if (command) lines.push(`${c.brand('$')} ${c.strong(command)}`);
    if (result) {
      lines.push(c.faint('─── output ───'));
      pushTextLines(lines, result, width, max, status === 'failed' ? c.error : c.muted);
    } else if (status === 'running') {
      lines.push(c.faint('waiting for output…'));
    }
    return lines;
  }

  if (['read_file', 'read_json', 'head_file', 'tail_file'].includes(name) && result) {
    lines.push(c.faint(`─── ${name} ───`));
    const file = asText(argValue(args, 'path', 'file', 'filename', 'target'));
    pushTextLines(lines, result, width, max, c.muted, true, detectLanguage(file));
    return lines;
  }

  if (name === 'git_diff' && result) {
    lines.push(c.faint('─── diff ───'));
    const { rows, truncated } = firstLines(result, max);
    for (const row of rows) {
      const text = row.length > MAX_BLOCK_LINE_CHARS ? `${row.slice(0, MAX_BLOCK_LINE_CHARS)}…` : row;
      const color = text.startsWith('+') && !text.startsWith('+++') ? c.diffAdded
        : text.startsWith('-') && !text.startsWith('---') ? c.diffRemoved
          : text.startsWith('@@') ? c.diffContext : c.syntaxPunctuation;
      const wrapped = wrapText(stripAnsi(text), width, { preserveWhitespace: true });
      for (const chunk of wrapped) lines.push(color(chunk));
    }
    if (truncated) lines.push(c.faint('… diff truncated'));
    return lines;
  }

  if (name === 'todo_write' && Array.isArray(args.todos)) {
    for (const todo of args.todos.slice(0, max)) {
      const mark = todo.status === 'done' ? c.success('[x]')
        : todo.status === 'in_progress' ? c.brand('[>]')
          : todo.status === 'blocked' ? c.error('[!]') : c.faint('[ ]');
      const wrapped = wrapText(stripAnsi(`${mark} ${todo.id || ''} ${todo.content || ''}`.trim()), width);
      for (const chunk of wrapped) lines.push(chunk);
    }
    return lines;
  }

  if (name.startsWith('ex_graph_') && result) {
    const preview = exGraphPreview(name, args, result, width, max);
    if (preview.length) {
      lines.push(...preview);
      return lines;
    }
  }

  if (result) {
    lines.push(c.faint(`─── ${name} ───`));
    const previewLimit = expanded ? max : Math.min(8, max);
    pushTextLines(lines, result, width, previewLimit, status === 'failed' ? c.error : c.muted);
  }
  return lines;
}

function renderToolCard(message, width, state = {}) {
  const inner = blockInnerWidth(width);
  const status = message.toolStatus || 'running';
  const accent = status === 'failed' ? colors.errorAccent : status === 'done' ? colors.toolAccent : palette.brand;
  const liveSeconds = status === 'running' && message.startedAt
    ? Math.max(0, (Date.now() - message.startedAt) / 1000)
    : null;
  const duration = message.durationMs != null
    ? ` • ${(message.durationMs / 1000).toFixed(1)}s`
    : liveSeconds != null
      ? ` • ${liveSeconds.toFixed(1)}s live`
      : status !== 'running' ? ' • 0.0s' : '';
  const expanded = message.expanded === false ? false : Boolean(message.expanded) || status === 'failed';
  const preview = previewBody(message, inner, expanded);
  const hasPreview = preview.length > 0;
  const hint = expanded
    ? (width >= 46 ? '[Ctrl+O close]' : '[^O close]')
    : hasPreview
      ? (width >= 52 ? '[Ctrl+O full]' : '[^O full]')
      : (width >= 52 ? '[Ctrl+O to view output]' : '[^O detail]');
  const prefix = `${toolMark(status, state.spinner || 0)} ${c.strong(message.name || 'tool')}`;
  const args = compactArgs(message.content);
  const suffix = `${c.faint(duration)} ${c.faint(hint)}`;
  const available = Math.max(0, inner - visibleWidth(prefix) - visibleWidth(suffix) - 2);
  const argText = available > 3 ? truncateAnsi(args, available, '…') : '';
  const label = `${prefix}${argText ? ` ${c.muted(argText)}` : ''}${suffix}`;
  const bodyLines = [];
  if (hasPreview) {
    bodyLines.push(...preview);
  } else if (status === 'running') {
    bodyLines.push(c.faint('running… waiting for output'));
  } else if (expanded) {
    const result = String(message.result || '').trim();
    if (result) {
      const clipped = result.length > 8000 ? `${result.slice(0, 8000)}\n… output truncated` : result;
      const rows = clipped.split('\n').slice(0, 80);
      for (const row of rows) {
        const wrapped = wrapText(stripAnsi(row), inner);
        for (const chunk of wrapped) bodyLines.push(status === 'failed' ? c.error(chunk) : c.muted(chunk));
      }
    } else {
      bodyLines.push(c.faint(status === 'running' ? 'waiting for result…' : '(no output)'));
    }
  }
  const result = String(message.result || '').trim();
  const bottomMeta = hasPreview && result && !['run_command', 'run_script', 'read_file', 'read_json', 'head_file', 'tail_file', 'git_diff'].includes(message.name)
    ? c.faint(firstLines(result, 1).rows[0].slice(0, 180))
    : '';
  return renderBlock({ width, accent, bg: colors.block, label, bodyLines, bottomMeta });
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
