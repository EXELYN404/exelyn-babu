const PALETTE = {
  k: '#050a10',
  c: '#38bdf8',
  C: '#7dd3fc',
  m: '#34d399',
  a: '#fbbf24',
  w: '#e8f7ff',
  d: '#0e1a28',
};

const HEAD = [
  '....kkkkkk....',
  '..kkCCCCCCkk..',
  '.kCCCCCCCCCCk.',
  '.kCCkkkkkkCCk.',
  'kCCCkwwwwkCCCk',
  'kCCCkwwwwkCCCk',
  'kCCCkkkkkkCCCk',
  'kCCCCCCCCCCCCk',
  'kCCCkkkkkkCCCk',
  '.kCCCCCCCCCCk.',
  '..kkCCCCCCkk..',
  '....kkkkkk....',
];

function paint(ctx, rows, ox, oy, scale, override = {}) {
  for (let y = 0; y < rows.length; y += 1) {
    for (let x = 0; x < rows[y].length; x += 1) {
      const ch = rows[y][x];
      if (ch === '.') continue;
      const color = override[ch] || PALETTE[ch] || PALETTE.c;
      ctx.fillStyle = color;
      ctx.fillRect(ox + x * scale, oy + y * scale, scale, scale);
    }
  }
}

function eyes(ctx, state, t, ox, oy, scale) {
  const blink = state === 'idle' && Math.floor(t / 2600) % 5 === 0 && (t % 2600) < 140;
  if (blink) return;
  const color = state === 'thinking' || state === 'working' ? PALETTE.a : PALETTE.w;
  ctx.fillStyle = color;
  ctx.fillRect(ox + 5 * scale, oy + 4 * scale, scale, scale);
  ctx.fillRect(ox + 10 * scale, oy + 4 * scale, scale, scale);
}

export function drawAvatar(canvas, state, t) {
  const ctx = canvas.getContext('2d');
  const scale = Math.max(1, Math.floor(canvas.width / 16));
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  paint(ctx, HEAD, 0, scale, scale);
  eyes(ctx, state, t, 0, scale, scale);

  const bob = Math.round(Math.sin(t / 420) * 0.5);
  if (state === 'thinking') {
    for (let i = 0; i < 3; i += 1) {
      const on = Math.floor(t / 260) % 3 === i;
      ctx.fillStyle = on ? PALETTE.a : PALETTE.d;
      ctx.fillRect((4 + i * 3) * scale, (0 + bob) * scale, scale, scale);
    }
  } else if (state === 'working') {
    const step = Math.floor(t / 160) % 4;
    const ring = [[0, 0], [15, 0], [15, 11], [0, 11]];
    ctx.fillStyle = PALETTE.m;
    for (let i = 0; i < 4; i += 1) {
      if (i === step) continue;
      ctx.fillRect(ring[i][0] * scale, ring[i][1] * scale, scale, scale);
    }
  } else if (state === 'done') {
    const spark = Math.floor(t / 220) % 2 === 0;
    if (spark) {
      ctx.fillStyle = PALETTE.a;
      ctx.fillRect(14 * scale, 1 * scale, scale, scale);
      ctx.fillRect(13 * scale, 2 * scale, scale, scale);
      ctx.fillRect(14 * scale, 3 * scale, scale, scale);
    }
  }
}

export function drawLogo(canvas) {
  const ctx = canvas.getContext('2d');
  const scale = Math.max(1, Math.floor(canvas.width / 14));
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const rows = [
    '.kkkkkkkkkkkk.',
    'kCCCCCCCCCCCCk',
    'kCCkkkkkkkkCCk',
    'kCCkwwwwwwkCCk',
    'kCCkwwkkkkkCCk',
    'kCCkwwwwwwkCCk',
    'kCCkwwkkkkkCCk',
    'kCCkwwwwwwkCCk',
    'kCCkkkkkkkkCCk',
    'kCCCCCCCCCCCCk',
    '.kkkkkkkkkkkk.',
  ];
  paint(ctx, rows, 0, 0, scale);
}

export function drawCubeSprite(canvas, t) {
  const ctx = canvas.getContext('2d');
  const scale = Math.max(1, Math.floor(canvas.width / 16));
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const frame = Math.floor(t / 600) % 2;
  const top = frame === 0
    ? ['.....kkkkkk.....', '...kkCCCCCCkk...', '.kkCCCCCCCCCCkk.', 'kCCCCCCCCCCCCCCk']
    : ['...kkkkkkkkkk...', '.kkCCCCCCCCCCkk.', 'kCCCCCCCCCCCCCCk', 'kCCCCCCCCCCCCCCk'];
  paint(ctx, top, 0, 2 * scale, scale);
  const body = [
    'kCCkkkkkkkkkkCCk',
    'kCCkddddddddkCCk',
    'kCCkddddddddkCCk',
    'kCCkddddddddkCCk',
    'kCCkddddddddkCCk',
    'kCCkkkkkkkkkkCCk',
    'kCCCCCCCCCCCCCCk',
    '.kkCCCCCCCCCCkk.',
    '...kkkkkkkkkk...',
  ];
  paint(ctx, body, 0, 6 * scale, scale);
  if (Math.floor(t / 400) % 2 === 0) {
    ctx.fillStyle = PALETTE.m;
    ctx.fillRect(7 * scale, 8 * scale, scale, scale);
  }
}
