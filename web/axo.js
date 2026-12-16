// EXELYN mascot "Axo" — hand-authored 32x32 pixel matrices (no image assets).
// Every pixel is painted with ctx.fillRect; nothing is loaded from disk.
const PALETTE = {"#": [18, 21, 28], "B": [30, 34, 45], "L": [42, 48, 64], "C": [45, 212, 191], "D": [56, 189, 248], "E": [230, 255, 251]};
const LAYERS = {
  tail: [
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '..........................#.....',
    '.....................BB..BB##...',
    '.....................#BBBBBBB#..',
    '......................#BBBBBBB#.',
    '.......................#####BCC#',
    '............................#BBB',
    '............................####',
    '................................',
  ],
  body: [
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '............#BBB.BBB#...........',
    '..........##BBBBBBBBB###........',
    '..........#BBBBBBBBBBBB#........',
    '..........#BBBLLLLLBBBB#........',
    '..........#BBLLLLLLLBBB#........',
    '.........#BBBLLLLLLLBBBB#.......',
    '........#BBBBLLLLLLLBBBB#.......',
    '.......#BB##BLLLLLLLBBBBB#......',
    '........##..#BLLLLLB#..BB.......',
    '.............#BLLLB#............',
    '...........##BBB#BBB#B..........',
    '...........##B##.##B##..........',
    '.............#.....#............',
    '................................',
    '................................',
  ],
  head: [
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '.............#######............',
    '...........##BBBBBBB##..........',
    '..........#BBBBBBBBBBB#.........',
    '.........#.BBBBBBBBBBB.#........',
    '.........#BB##BBBBB##BB#........',
    '..........BB##BBBBB##BB.........',
    '.........#BB##LLLLL##BB#........',
    '.........#BBLLLLLLLLLBB#........',
    '...........LLLLLLLLLLL..........',
    '..........#LLLL###LLLL#.........',
    '...........#LLLLLLLLL#..........',
    '............#LLLLLLL#...........',
    '................L...............',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
  ],
  gills: [
    '................................',
    '................................',
    '................................',
    '................................',
    '....C.......................C...',
    '.....CC...................CC....',
    '.......D.................D......',
    '........DD.............DD.......',
    '...CC.....D...........D.....CC..',
    '.....CD...................DC....',
    '.......DDD.............DDD......',
    '................................',
    '....CCCD.................DCCC...',
    '........DDD...........DDD.......',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
    '................................',
  ],
};

const GRID = 32;
const PX = 4;
const CANVAS = GRID * PX;

const S = {
  gaze: { x: 0, y: 0 },
  manualUntil: 0,
  autoTarget: { x: 0, y: 0 },
  pupil: { x: 0, vx: 0, y: 0, vy: 0 },
  tilt: { x: 0, vx: 0 },
  hop: { x: 0, vx: 0 },
  blinkStart: -1,
  nextBlink: 2400,
  doubleBlink: false,
  nextGlance: 3000,
  glanceUntil: 0,
  nextMicro: 6000,
  microUntil: 0,
  microKind: '',
  flutter: 0,
  typing: false,
  hovering: false,
  last: 0,
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function setAxoGaze(x, y) {
  S.gaze.x = clamp(x, -1, 1);
  S.gaze.y = clamp(y, -1, 1);
  S.manualUntil = performance.now() + 2200;
}

export function setAxoTyping(value) { S.typing = Boolean(value); }
export function setAxoHover(value) { S.hovering = Boolean(value); }
export function pulseAxo() { S.hop.vx = 26; S.tilt.vx += 2; }

function spring(part, target, stiffness, damping, dt) {
  part.vx += ((target - part.x) * stiffness - part.vx * damping) * dt;
  part.x += part.vx * dt;
  return part.x;
}

function drawMatrix(ctx, rows, offsetX, offsetY, rowShift) {
  for (let y = 0; y < GRID; y += 1) {
    const row = rows[y];
    const dx = rowShift ? rowShift(y) : 0;
    let runColor = null;
    let runStart = 0;
    for (let x = 0; x <= GRID; x += 1) {
      const ch = x < GRID ? row[x] : '.';
      const color = ch === '.' ? null : PALETTE[ch];
      if (color !== runColor) {
        if (runColor) {
          ctx.fillStyle = `rgb(${runColor[0]},${runColor[1]},${runColor[2]})`;
          ctx.fillRect((runStart + offsetX + dx) * PX, (y + offsetY) * PX, (x - runStart) * PX, PX);
        }
        runColor = color;
        runStart = x;
      }
    }
  }
}

function drawEyes(ctx, px, py, lid, happy) {
  const sockets = [[12, 9], [19, 9]];
  for (const [sx, sy] of sockets) {
    if (happy) {
      ctx.fillStyle = 'rgb(45,212,191)';
      ctx.fillRect((sx + 1) * PX, (sy + 2) * PX, PX, PX);
      ctx.fillRect(sx * PX, (sy + 1) * PX, PX, PX);
      ctx.fillRect((sx + 2) * PX, (sy + 1) * PX, PX, PX);
      continue;
    }
    ctx.fillStyle = 'rgb(45,212,191)';
    ctx.fillRect((sx + px) * PX, (sy + 1 + py) * PX, PX * 2, PX * 2);
    ctx.fillStyle = 'rgb(230,255,251)';
    ctx.fillRect((sx + px) * PX, (sy + 1 + py) * PX, PX, PX);
    ctx.fillStyle = 'rgb(18,21,28)';
    ctx.fillRect((sx + px) * PX, (sy + 2 + py) * PX, PX, PX);
    if (lid > 0) {
      ctx.fillStyle = 'rgb(18,21,28)';
      for (let i = 0; i < lid; i += 1) {
        ctx.fillRect(sx * PX, (sy + i) * PX, PX * 2, PX);
      }
    }
  }
}

export function drawAxo(target, state = 'idle', time = 0) {
  const dt = clamp((time - S.last) / 1000, 0.008, 0.05) || 0.016;
  S.last = time;
  const t = time / 1000;
  const busy = state === 'thinking' || state === 'working';

  if (time > S.nextGlance) {
    const dirs = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }, { x: 0, y: 0 }];
    S.autoTarget = dirs[Math.floor(Math.random() * dirs.length)];
    S.glanceUntil = time + 800 + Math.random() * 900;
    S.nextGlance = time + 2500 + Math.random() * 2500;
  }
  if (time > S.glanceUntil) S.autoTarget = { x: 0, y: 0 };

  if (time > S.nextMicro) {
    const kinds = ['hop', 'flutter', 'tilt'];
    S.microKind = kinds[Math.floor(Math.random() * kinds.length)];
    S.microUntil = time + 650 + Math.random() * 450;
    S.nextMicro = time + 5000 + Math.random() * 5000;
    if (S.microKind === 'hop') S.hop.vx = 18;
    if (S.microKind === 'flutter') S.flutter = 1;
  }
  if (time > S.microUntil) { S.microKind = ''; S.flutter = 0; }

  if (time > S.nextBlink) {
    S.blinkStart = time;
    S.nextBlink = time + 2500 + Math.random() * 2500;
    S.doubleBlink = Math.random() > 0.7;
  }
  let lid = 0;
  const elapsed = time - S.blinkStart;
  if (S.blinkStart > 0 && elapsed < 140) lid = elapsed < 60 ? 1 : 2;
  else if (S.doubleBlink && elapsed > 190 && elapsed < 300) lid = 1;
  else if (S.doubleBlink && elapsed > 300) S.doubleBlink = false;

  const manual = time < S.manualUntil;
  const aim = S.typing ? { x: 0, y: 1 } : manual ? S.gaze : S.autoTarget;
  const pupilX = clamp(Math.round(spring(S.pupil, aim.x * 2, 180, 15, dt)), -2, 2);
  const pupilY = clamp(Math.round(spring(S.pupil, aim.y * 1, 180, 15, dt)), -1, 1);
  const tilt = Math.round(spring(S.tilt, aim.x * 0.8 + (S.hovering ? 1 : 0) + (S.microKind === 'tilt' ? 1 : 0), 130, 11, dt));
  const hop = spring(S.hop, 0, 150, 10, dt);

  const bodyBob = Math.round(Math.sin(t * 2.8));
  const headBob = Math.round(Math.sin(t * 2.8 + 1.1));
  const hopOffset = -Math.round(Math.abs(hop) * 0.25);

  const ctx = target.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, target.width, target.height);
  ctx.save();
  const scale = target.width / CANVAS;
  ctx.scale(scale, scale);

  drawMatrix(ctx, LAYERS.tail, 0, 0, (y) => Math.round(Math.sin(t * 2.2 + y * 0.35) * 1.5));
  drawMatrix(ctx, LAYERS.body, 0, bodyBob + hopOffset);
  drawMatrix(ctx, LAYERS.head, tilt, headBob + hopOffset);
  drawMatrix(ctx, LAYERS.gills, tilt, headBob + hopOffset, (y) => Math.round(Math.sin(t * (busy ? 4.6 : 3.1) + y * 0.6) * (1.2 + S.flutter)));

  drawEyes(ctx, pupilX, pupilY, lid, state === 'done');

  if (busy) {
    ctx.fillStyle = 'rgb(45,212,191)';
    for (let i = 0; i < 3; i += 1) {
      const angle = t * 2.4 + (i * Math.PI * 2) / 3;
      ctx.fillRect(Math.round(16 + Math.cos(angle) * 12) * PX, Math.round(10 + Math.sin(angle) * 6 + headBob) * PX, PX, PX);
    }
  }
  ctx.restore();
}
