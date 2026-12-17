// Hand-built 16x16 pixel icons rendered as crisp SVG rects (colour follows CSS `color`).

const rect = (x, y, w = 1, h = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`;

function line(x0, y0, x1, y1) {
  const points = [];
  let dx = Math.abs(x1 - x0);
  let dy = -Math.abs(y1 - y0);
  let sx = x0 < x1 ? 1 : -1;
  let sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    points.push(rect(x, y));
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return points.join('');
}

function ring(cx, cy, r, thickness = 1) {
  const out = [];
  for (let y = cy - r; y <= cy + r; y += 1) {
    for (let x = cx - r; x <= cx + r; x += 1) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= r && d > r - thickness) out.push(rect(x, y));
    }
  }
  return out.join('');
}

const ICONS = {
  plus: rect(7, 3, 2, 10) + rect(3, 7, 10, 2),
  menu: rect(2, 4, 12, 1) + rect(2, 8, 12, 1) + rect(2, 12, 12, 1),
  close: line(4, 4, 11, 11) + line(11, 4, 4, 11),
  send: rect(3, 7, 9, 2) + rect(9, 5, 1, 2) + rect(9, 9, 1, 2) + rect(10, 6, 2, 1) + rect(10, 9, 2, 1) + rect(12, 7, 1, 2),
  chat: rect(4, 3, 8, 1) + rect(3, 4, 1, 8) + rect(12, 4, 1, 8) + rect(4, 12, 5, 1)
    + rect(5, 13, 2, 1) + rect(4, 14, 2, 1)
    + rect(5, 7, 1, 2) + rect(7, 7, 1, 2) + rect(9, 7, 1, 2),
  files: rect(2, 4, 5, 1) + rect(2, 5, 1, 2) + rect(2, 7, 12, 1) + rect(2, 7, 1, 6) + rect(13, 7, 1, 6) + rect(2, 12, 12, 1),
  terminal: rect(2, 3, 12, 1) + rect(2, 4, 1, 9) + rect(13, 4, 1, 9) + rect(2, 12, 12, 1)
    + rect(4, 6, 1, 1) + rect(5, 7, 1, 1) + rect(6, 8, 1, 1) + rect(5, 9, 1, 1) + rect(4, 10, 1, 1)
    + rect(8, 10, 4, 1),
  cube: line(8, 1, 14, 5) + line(14, 5, 8, 9) + line(8, 9, 2, 5) + line(2, 5, 8, 1),
  graph: rect(7, 2, 2, 2) + rect(2, 11, 2, 2) + rect(12, 11, 2, 2)
    + line(8, 4, 3, 11) + line(8, 4, 13, 11) + rect(7, 7, 2, 2)
    + line(2, 5, 2, 10) + line(14, 5, 14, 10) + line(8, 9, 8, 14)
    + line(2, 10, 8, 14) + line(14, 10, 8, 14),
  gear: ring(8, 8, 4) + rect(7, 1, 2, 2) + rect(7, 13, 2, 2) + rect(1, 7, 2, 2) + rect(13, 7, 2, 2)
    + rect(3, 3, 1, 1) + rect(12, 3, 1, 1) + rect(3, 12, 1, 1) + rect(12, 12, 1, 1) + rect(7, 7, 2, 2),
  sound: rect(3, 6, 2, 4) + rect(5, 5, 1, 6) + rect(6, 4, 1, 8) + rect(7, 3, 1, 10)
    + line(10, 5, 10, 10) + line(12, 4, 12, 11),
  copy: rect(3, 3, 7, 1) + rect(3, 3, 1, 7) + rect(9, 3, 1, 7) + rect(3, 9, 7, 1)
    + rect(6, 6, 7, 1) + rect(6, 6, 1, 7) + rect(12, 6, 1, 7) + rect(6, 12, 7, 1),
  spark: rect(7, 2, 2, 12) + rect(2, 7, 12, 2) + rect(5, 5, 1, 1) + rect(10, 5, 1, 1) + rect(5, 10, 1, 1) + rect(10, 10, 1, 1),
  check: line(3, 8, 6, 11) + line(6, 11, 12, 4),
  search: ring(7, 7, 4) + line(10, 10, 13, 13),
  chevronLeft: line(10, 4, 6, 8) + line(6, 8, 10, 12),
  chevronRight: line(6, 4, 10, 8) + line(10, 8, 6, 12),
  code: line(6, 4, 2, 8) + line(2, 8, 6, 12) + line(10, 4, 14, 8) + line(14, 8, 10, 12),
  panelLeft: rect(2, 3, 12, 1) + rect(2, 12, 12, 1) + rect(2, 4, 1, 8) + rect(13, 4, 1, 8)
    + rect(6, 4, 1, 8) + rect(3, 6, 2, 1) + rect(3, 8, 2, 1),
  panelLeftClose: rect(2, 3, 12, 1) + rect(2, 12, 12, 1) + rect(2, 4, 1, 8) + rect(13, 4, 1, 8)
    + rect(6, 4, 1, 8) + rect(9, 6, 1, 1) + rect(8, 7, 1, 1) + rect(7, 8, 1, 1) + rect(8, 9, 1, 1) + rect(9, 10, 1, 1),
  panelLeftOpen: rect(2, 3, 12, 1) + rect(2, 12, 12, 1) + rect(2, 4, 1, 8) + rect(13, 4, 1, 8)
    + rect(6, 4, 1, 8) + rect(7, 6, 1, 1) + rect(8, 7, 1, 1) + rect(9, 8, 1, 1) + rect(8, 9, 1, 1) + rect(7, 10, 1, 1),
  panelRight: rect(2, 3, 12, 1) + rect(2, 12, 12, 1) + rect(2, 4, 1, 8) + rect(13, 4, 1, 8)
    + rect(9, 4, 1, 8) + rect(11, 6, 2, 1) + rect(11, 8, 2, 1),
  panelRightClose: rect(2, 3, 12, 1) + rect(2, 12, 12, 1) + rect(2, 4, 1, 8) + rect(13, 4, 1, 8)
    + rect(9, 4, 1, 8) + rect(4, 6, 1, 1) + rect(5, 7, 1, 1) + rect(6, 8, 1, 1) + rect(5, 9, 1, 1) + rect(4, 10, 1, 1),
  split: rect(2, 3, 12, 1) + rect(2, 12, 12, 1) + rect(2, 4, 1, 8) + rect(13, 4, 1, 8)
    + rect(7, 4, 1, 8) + rect(8, 5, 3, 1) + rect(8, 7, 3, 1) + rect(8, 9, 2, 1),
  dot: rect(6, 6, 4, 4),
};

export function iconSvg(name, extraClass = '') {
  const body = ICONS[name] || ICONS.dot;
  return `<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"${extraClass ? ` class="${extraClass}"` : ''}>${body}</svg>`;
}

export function paintIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    el.innerHTML = iconSvg(el.dataset.icon);
  }
}
