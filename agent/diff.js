'use strict';

function splitLines(text) {
  const value = String(text == null ? '' : text);
  if (!value) return [];
  return value.replace(/\r\n/g, '\n').split('\n');
}

function lcsMatrix(a, b) {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = Array.from({ length: rows }, () => new Uint16Array(cols));
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      table[i][j] = a[i - 1] === b[j - 1]
        ? table[i - 1][j - 1] + 1
        : Math.max(table[i - 1][j], table[i][j - 1]);
    }
  }
  return table;
}

function diffOps(before, after) {
  const a = splitLines(before);
  const b = splitLines(after);
  const table = lcsMatrix(a, b);
  const ops = [];
  let i = a.length;
  let j = b.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) {
      ops.push({ type: ' ', text: a[i - 1], oldNo: i, newNo: j });
      i -= 1;
      j -= 1;
    } else if (j > 0 && (i === 0 || table[i][j - 1] >= table[i - 1][j])) {
      ops.push({ type: '+', text: b[j - 1], oldNo: null, newNo: j });
      j -= 1;
    } else {
      ops.push({ type: '-', text: a[i - 1], oldNo: i, newNo: null });
      i -= 1;
    }
  }
  return ops.reverse();
}

function buildHunks(ops, context = 3) {
  const changed = ops
    .map((op, index) => (op.type !== ' ' ? index : -1))
    .filter((index) => index >= 0);
  if (!changed.length) return [];
  const ranges = [];
  for (const index of changed) {
    const start = Math.max(0, index - context);
    const end = Math.min(ops.length, index + context + 1);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }
  return ranges.map((range, index) => {
    const lines = ops.slice(range.start, range.end);
    const oldLines = lines.filter((line) => line.type !== '+');
    const newLines = lines.filter((line) => line.type !== '-');
    return {
      index,
      oldStart: oldLines[0]?.oldNo || 0,
      oldLines: oldLines.length,
      newStart: newLines[0]?.newNo || 0,
      newLines: newLines.length,
      lines,
    };
  });
}

function unified(before, after, options = {}) {
  const file = options.file || 'file';
  const ops = diffOps(before, after);
  const hunks = buildHunks(ops, options.context == null ? 3 : options.context);
  const lines = [`--- a/${file}`, `+++ b/${file}`];
  for (const hunk of hunks) {
    lines.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`);
    for (const line of hunk.lines) lines.push(`${line.type}${line.text}`);
  }
  return { file, ops, hunks, text: lines.join('\n'), added: ops.filter((op) => op.type === '+').length, removed: ops.filter((op) => op.type === '-').length };
}

function applyHunks(before, hunks, selected = null) {
  const source = splitLines(before);
  const chosen = selected == null ? new Set(hunks.map((hunk) => hunk.index)) : new Set(selected);
  const result = [];
  let cursor = 0;
  for (const hunk of hunks) {
    const oldStart = Math.max(0, hunk.oldStart - 1);
    while (cursor < oldStart) result.push(source[cursor++]);
    const oldEnd = oldStart + hunk.oldLines;
    if (chosen.has(hunk.index)) {
      for (const line of hunk.lines) if (line.type !== '-') result.push(line.text);
    } else {
      for (let index = oldStart; index < oldEnd; index++) result.push(source[index]);
    }
    cursor = oldEnd;
  }
  while (cursor < source.length) result.push(source[cursor++]);
  return result.join('\n');
}

module.exports = { splitLines, diffOps, buildHunks, unified, applyHunks };
