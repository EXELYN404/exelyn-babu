'use strict';

const MAX_DIFF_CELLS = Math.max(100000, Number(process.env.EXELYN_DIFF_MAX_CELLS) || 4000000);
const MAX_DIFF_DEPTH = Math.max(1, Number(process.env.EXELYN_DIFF_MAX_DEPTH) || 24);

function splitLines(text) {
  const value = String(text == null ? '' : text);
  if (!value) return [];
  return value.replace(/\r\n/g, '\n').split('\n');
}

function lcsOps(a, aStart, aEnd, b, bStart, bEnd) {
  const rows = aEnd - aStart;
  const cols = bEnd - bStart;
  if (rows <= 0 || cols <= 0 || rows * cols > MAX_DIFF_CELLS) return null;
  const table = Array.from({ length: rows + 1 }, () => new Uint16Array(cols + 1));
  for (let i = 1; i <= rows; i++) {
    for (let j = 1; j <= cols; j++) {
      table[i][j] = a[aStart + i - 1] === b[bStart + j - 1]
        ? table[i - 1][j - 1] + 1
        : Math.max(table[i - 1][j], table[i][j - 1]);
    }
  }
  const ops = [];
  let i = rows;
  let j = cols;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[aStart + i - 1] === b[bStart + j - 1]) {
      ops.push({ type: ' ', text: a[aStart + i - 1], oldNo: aStart + i, newNo: bStart + j });
      i -= 1;
      j -= 1;
    } else if (j > 0 && (i === 0 || table[i][j - 1] >= table[i - 1][j])) {
      ops.push({ type: '+', text: b[bStart + j - 1], oldNo: null, newNo: bStart + j });
      j -= 1;
    } else {
      ops.push({ type: '-', text: a[aStart + i - 1], oldNo: aStart + i, newNo: null });
      i -= 1;
    }
  }
  return ops.reverse();
}

function coarseOps(a, aStart, aEnd, b, bStart, bEnd) {
  const ops = [];
  for (let i = aStart; i < aEnd; i++) {
    ops.push({ type: '-', text: a[i], oldNo: i + 1, newNo: null });
  }
  for (let j = bStart; j < bEnd; j++) {
    ops.push({ type: '+', text: b[j], oldNo: null, newNo: j + 1 });
  }
  return ops;
}

function uniqueAnchors(a, aStart, aEnd, b, bStart, bEnd) {
  const aCount = new Map();
  const bCount = new Map();
  for (let i = aStart; i < aEnd; i++) aCount.set(a[i], (aCount.get(a[i]) || 0) + 1);
  for (let j = bStart; j < bEnd; j++) bCount.set(b[j], (bCount.get(b[j]) || 0) + 1);
  const bPositions = new Map();
  for (let j = bStart; j < bEnd; j++) {
    if (aCount.get(b[j]) === 1 && bCount.get(b[j]) === 1) bPositions.set(b[j], j);
  }
  const candidates = [];
  for (let i = aStart; i < aEnd; i++) {
    if (aCount.get(a[i]) !== 1) continue;
    const j = bPositions.get(a[i]);
    if (j !== undefined) candidates.push([i, j]);
  }
  if (!candidates.length) return [];
  const tails = [];
  const prev = new Array(candidates.length).fill(-1);
  for (let index = 0; index < candidates.length; index++) {
    const value = candidates[index][1];
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (candidates[tails[mid]][1] < value) low = mid + 1;
      else high = mid;
    }
    if (low > 0) prev[index] = tails[low - 1];
    tails[low] = index;
  }
  const anchors = [];
  let cursor = tails.length ? tails[tails.length - 1] : -1;
  while (cursor >= 0) {
    anchors.push(candidates[cursor]);
    cursor = prev[cursor];
  }
  return anchors.reverse();
}

function appendRange(ops, a, aStart, aEnd, b, bStart, bEnd, depth = 0) {
  while (aStart < aEnd && bStart < bEnd && a[aStart] === b[bStart]) {
    ops.push({ type: ' ', text: a[aStart], oldNo: aStart + 1, newNo: bStart + 1 });
    aStart += 1;
    bStart += 1;
  }
  let suffixA = aEnd;
  let suffixB = bEnd;
  while (suffixA > aStart && suffixB > bStart && a[suffixA - 1] === b[suffixB - 1]) {
    suffixA -= 1;
    suffixB -= 1;
  }
  const suffix = [];
  for (let offset = 0; suffixA + offset < aEnd; offset++) {
    suffix.push({ type: ' ', text: a[suffixA + offset], oldNo: suffixA + offset + 1, newNo: suffixB + offset + 1 });
  }
  aEnd = suffixA;
  bEnd = suffixB;
  if (aStart < aEnd || bStart < bEnd) {
    const anchors = depth < MAX_DIFF_DEPTH ? uniqueAnchors(a, aStart, aEnd, b, bStart, bEnd) : [];
    if (anchors.length) {
      let ai = aStart;
      let bj = bStart;
      for (const [anchorA, anchorB] of anchors) {
        appendRange(ops, a, ai, anchorA, b, bj, anchorB, depth + 1);
        ops.push({ type: ' ', text: a[anchorA], oldNo: anchorA + 1, newNo: anchorB + 1 });
        ai = anchorA + 1;
        bj = anchorB + 1;
      }
      appendRange(ops, a, ai, aEnd, b, bj, bEnd, depth + 1);
    } else {
      const lcs = lcsOps(a, aStart, aEnd, b, bStart, bEnd);
      if (lcs) {
        for (const op of lcs) ops.push(op);
      } else {
        for (const op of coarseOps(a, aStart, aEnd, b, bStart, bEnd)) ops.push(op);
      }
    }
  }
  for (const op of suffix) ops.push(op);
}

function diffOps(before, after) {
  const a = splitLines(before);
  const b = splitLines(after);
  const ops = [];
  appendRange(ops, a, 0, a.length, b, 0, b.length);
  return ops;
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
