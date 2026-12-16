// EXELYN mascot "Axo" — pixel grid from assets/axo-mascot-512.png, tablet & badge removed,
// both hands rebuilt empty and resting at the sides.
export const AXO_PALETTE = ["#70cbb1", "#408a8a", "#555e65", "#245e6b", "#404751", "#3c444f", "#3b444f", "#3b434f", "#3b434e", "#3b434d", "#2c4653", "#39404b", "#2f3643", "#233443", "#212a37", "#201f2b", "#0c121f", "#00033e", "#000100", "#000000"];
export const AXO_ROWS = [
  '................................................................',
  '................................................................',
  '..............313..............................11...............',
  '..............101.............................1003..............',
  '.............3000............................a0001..............',
  '.............10103..........................330101..............',
  '.............11e003.........................101f01..............',
  '............311f003.........................00ac013.............',
  '............301f103.......................3301ca003.............',
  '.............11ca013....gecb44445cdeg.....100ab301..............',
  '.............11d5303..fc222244444444bef...00a4e11a..............',
  '.............10abb31gd2222bbbbbbbbb844bef11c4ca003..............',
  '......101.....11e4be42222495888888889949ca549e113.....313.......',
  '......1003a...31ace422224b888888888888899448f113.....1001.......',
  '......100003..311f22424b978888888888888858be3013..3110001.......',
  '......30a301a...d6224bb8888888888888888885ea13...d100a003.......',
  '.......11f3001..e2b46858888888888888888885bdg..a1101cd01........',
  '......310aca111e42bb58888888888888554888885cf.31013ce11a........',
  '.......311db5bae25cac5888888888885ccc588885bea33a44e1003........',
  '........a00debcc2e13fc58888888895ff33e58888544444cd1013.........',
  '.........1113df4931b0e4888888884e20g13c58888bbcee3101a..........',
  '...........311d2c0ae2e4988888894ea1g30e4885cee3111333...........',
  '..............d2e03fge4888885894cggg20e4885ced3111..............',
  '.........3.33.b4c21eeb5b9888b888bfdd02c5888ceg..................',
  '......10100103c49bbcb55cb68bc5885bfa4c5885bcfd333d33............',
  '......1001113cc4b595855444445885555bb59885ccba100100101.........',
  '......a10afecef49885cdbcceccb88bec5658885bdcb4ba..11000a........',
  '........3111313c49888cedcccceeeec58888859cdedfcccefa003.........',
  '....................8454455459955888885bcced......111a..........',
  '....................899998898888988858cdcdf.a.....1a............',
  '....................b855588888855559bcccef.......a3.............',
  '....................eccbbb98899bbccccdef........................',
  '....................ffeeeccccccdddddefg.........................',
  '......................feeeddddddcddeece.........................',
  '.....................fbcdddccddeedcc9844........................',
  '....................f458bcccdddccb858972........................',
  '....................44c5559bbbb855888962.4......................',
  '....................4cb58885558888885962.888.4..................',
  '....................bc49888888888889b5542888222b....gc4224e.....',
  '....................bc48888888888885ec4bb88884cb...d2111111e....',
  '....................eb48888888888885cfb5488884cf..41125c224f....',
  '....................e4888888888888889eeb998888f..4114ccb2c......',
  '....................e4888888888888888cefcc8888..4126bbc17.......',
  '....................e4888888888888885bcffff888e2226b4e22g.......',
  '....................d4888888888888888bceff.888822b74cb1d........',
  '....................d88888888888888888cec4288884d849e22g........',
  '...................2888888888888888889cefdb2888b444cc2c.........',
  '..................88888888888888888888ceec88888444be22f.........',
  '..................c88c8888888888888889ceecc88c8989ec2b..........',
  '....................feb588888888888889cccc688558bee22f..........',
  '....................eceb58888888858885cddcb9bbbcee22c...........',
  '....................e4dec95555555bb585beecccccefc22b............',
  '....................c4bcedccbbbccdb5888eecdeeee422bg............',
  '....................c49beeedccccccb8885cfcdc74224e..............',
  '....................e4b5cdeffeeefeb5885ce44224ceg...............',
  '....................f458bce......fc5885cg.fff...................',
  '.....................e48bcf.......e5885df.......................',
  '...................edc889ce.......fb585e........................',
  '..................ebb4b58cf.......fb595cf.......................',
  '..................fecdc6df........e575b7bf......................',
  '...................ffgdfg.........eceb8fef......................',
  '..................................f..fc.........................',
  '................................................................',
  '................................................................',
];

const SIZE = 64;
const CHARS = '0123456789abcdefghij';
const BODY = [59, 67, 78];
const LIGHT = [110, 231, 183];

let base = null;
let off = null;
let offCtx = null;
let imgData = null;
let dest = null;

// Layer masks: every pixel belongs to exactly one articulated layer.
const layerOf = new Uint8Array(SIZE * SIZE); // 0 none, 1 body, 2 head, 3 gills, 4 tail, 5 pupil
const pupilSpots = [];
const PUPIL = 5;

const S = {
  gaze: { x: 0, y: 0 },
  manualUntil: 0,
  autoTarget: { x: 0, y: 0 },
  pupil: { x: 0, vx: 0, y: 0, vy: 0 },
  tilt: { x: 0, vx: 0 },
  hop: { x: 0, vx: 0 },
  puff: { x: 0, vx: 0 },
  blinkStart: -1,
  nextBlink: 2200,
  doubleBlink: false,
  nextGlance: 3200,
  glanceUntil: 0,
  nextMicro: 7000,
  microUntil: 0,
  microKind: '',
  typing: false,
  hovering: false,
  last: 0,
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function setAxoGaze(x, y) {
  S.gaze.x = clamp(x, -1, 1);
  S.gaze.y = clamp(y, -1, 1);
  S.manualUntil = performance.now() + 2200;
}

export function setAxoTyping(value) { S.typing = Boolean(value); }
export function setAxoHover(value) { S.hovering = Boolean(value); }
export function pulseAxo() { S.hop.vx = 30; S.tilt.vx += 2.4; }

function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

const inBox = (x, y, x0, y0, x1, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const isEyeBox = (x, y) => inBox(x, y, 24, 16, 31, 23) || inBox(x, y, 33, 16, 40, 23);

function buildLayers() {
  const colors = AXO_PALETTE.map(hexToRgb);
  for (let y = 0; y < SIZE; y += 1) {
    const row = AXO_ROWS[y];
    for (let x = 0; x < row.length; x += 1) {
      const index = CHARS.indexOf(row[x]);
      if (index < 0) continue;
      const color = colors[index];
      const offset = (y * SIZE + x) * 4;
      base[offset] = color[0];
      base[offset + 1] = color[1];
      base[offset + 2] = color[2];
      base[offset + 3] = 255;

      const lum = 0.299 * color[0] + 0.587 * color[1] + 0.114 * color[2];
      let layer = 1;
      if (isEyeBox(x, y) && lum > 110) layer = PUPIL;
      else if (y >= 9 && y <= 32 && (x <= 18 || x >= 47)) layer = 3;
      else if (x >= 44 && y >= 38) layer = 4;
      else if (y >= 8 && y <= 33 && x >= 19 && x <= 46) layer = 2;
      layerOf[y * SIZE + x] = layer;
      if (layer === PUPIL) pupilSpots.push({ x, y, color });
    }
  }
}

function init() {
  base = new Uint8ClampedArray(SIZE * SIZE * 4);
  buildLayers();
  off = document.createElement('canvas');
  off.width = SIZE;
  off.height = SIZE;
  offCtx = off.getContext('2d');
  imgData = offCtx.createImageData(SIZE, SIZE);
  dest = imgData.data;
}

function paint(x, y, color) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  const offset = (y * SIZE + x) * 4;
  dest[offset] = color[0];
  dest[offset + 1] = color[1];
  dest[offset + 2] = color[2];
  dest[offset + 3] = 255;
}

function spring(part, target, stiffness, damping, dt) {
  part.vx += ((target - part.x) * stiffness - part.vx * damping) * dt;
  part.x += part.vx * dt;
  return part.x;
}

function autonomous(now) {
  if (now > S.nextGlance) {
    const dirs = [
      { x: -0.9, y: 0.15 }, { x: 0.9, y: 0.15 },
      { x: 0.15, y: -0.9 }, { x: 0, y: 0.9 }, { x: 0, y: 0 },
    ];
    S.autoTarget = dirs[Math.floor(Math.random() * dirs.length)];
    S.glanceUntil = now + 800 + Math.random() * 900;
    S.nextGlance = now + 2500 + Math.random() * 2800;
  }
  if (now > S.glanceUntil) S.autoTarget = { x: 0, y: 0 };

  if (now > S.nextMicro) {
    const kinds = ['puff', 'tilt', 'hop'];
    S.microKind = kinds[Math.floor(Math.random() * kinds.length)];
    S.microUntil = now + 700 + Math.random() * 500;
    S.nextMicro = now + 6000 + Math.random() * 6000;
    if (S.microKind === 'hop') S.hop.vx = 22;
    if (S.microKind === 'puff') S.puff.vx = 8;
  }
  if (now > S.microUntil) S.microKind = '';
}

export function drawAxo(target, state = 'idle', time = 0) {
  if (!base) init();
  const dt = clamp((time - S.last) / 1000, 0.008, 0.05) || 0.016;
  S.last = time;
  const t = time / 1000;
  const busy = state === 'thinking' || state === 'working';

  autonomous(time);

  // blinking: 150ms close/open, occasional double blink
  if (time > S.nextBlink) {
    S.blinkStart = time;
    S.nextBlink = time + 2500 + Math.random() * 3000;
    S.doubleBlink = Math.random() > 0.68;
  }
  let lid = 0;
  const elapsed = time - S.blinkStart;
  if (S.blinkStart > 0 && elapsed < 150) lid = elapsed < 60 ? 2 : elapsed < 100 ? 3 : 2;
  else if (S.doubleBlink && S.blinkStart > 0 && elapsed > 200 && elapsed < 320) lid = 2;
  else if (S.doubleBlink && S.blinkStart > 0 && elapsed > 320) S.doubleBlink = false;

  const manual = time < S.manualUntil;
  const aim = S.typing ? { x: 0, y: 0.95 } : manual ? S.gaze : S.autoTarget;
  const pupilX = spring(S.pupil, aim.x * 2.1, 180, 15, dt);
  const pupilY = spring(S.pupil, aim.y * 1.5, 180, 15, dt);
  const tilt = spring(S.tilt, aim.x * 0.6 + (S.hovering ? 0.5 : 0) + (S.microKind === 'tilt' ? 1.1 : 0), 130, 11, dt);
  const hop = spring(S.hop, 0, 150, 10, dt);
  const puff = spring(S.puff, 0, 90, 8, dt);

  const bodyBob = Math.round(Math.sin(t * 2.8) * 1.2);
  const headBob = Math.round(Math.sin(t * 2.8 + 0.9) * 1.1);
  const tiltX = Math.round(tilt);
  const lookX = Math.round(pupilX);
  const lookY = Math.round(pupilY);
  const gillAmp = busy ? 2 : 1.5;

  dest.fill(0);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const layer = layerOf[y * SIZE + x];
      if (!layer) continue;
      let sx = x;
      let sy = y;
      if (layer === 4) {
        sx = x - Math.round(Math.sin(t * 2.1 + (62 - y) * 0.22) * 2.4);
      } else if (layer === 3) {
        sx = x - Math.round(Math.sin(t * (busy ? 5.2 : 3.4) + y * 0.55 + (x < 32 ? 0 : 0.7)) * gillAmp);
        sy = y + headBob;
      } else if (layer === 2) {
        sx = x - tiltX;
        sy = y + headBob;
      } else if (layer === PUPIL) {
        continue;
      } else {
        sy = y + bodyBob - Math.round(hop * 0.1);
      }
      if (sx < 0 || sy < 0 || sx >= SIZE || sy >= SIZE) continue;
      const offset = (sy * SIZE + sx) * 4;
      if (base[offset + 3] === 0) continue;
      paint(x, y, [base[offset], base[offset + 1], base[offset + 2]]);
    }
  }

  // pupils: own spring-driven layer
  for (const spot of pupilSpots) {
    paint(spot.x + tiltX + lookX, spot.y + headBob + lookY, spot.color);
  }

  // eyelids
  if (lid > 0) {
    for (const x0 of [24, 33]) {
      for (let row = 0; row < lid; row += 1) {
        for (let x = x0; x <= x0 + 6; x += 1) paint(x, 16 + row, BODY);
      }
    }
  }

  if (target.width >= 64) {
    if (busy) {
      for (let i = 0; i < 4; i += 1) {
        const angle = t * 2.2 + (i * Math.PI) / 2;
        paint(32 + Math.cos(angle) * 19, 18 + Math.sin(angle) * 9 + headBob, LIGHT);
      }
    }
    if (state === 'done') {
      for (let i = 0; i < 3; i += 1) paint(30 + i * 3, 12 + headBob + (i % 2), LIGHT);
    }
  }

  offCtx.putImageData(imgData, 0, 0);
  const ctx = target.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, target.width, target.height);
  const scale = Math.max(1, Math.floor(target.width / SIZE));
  const size = SIZE * scale;
  const breath = 1 + puff * 0.004 + Math.sin(t * 2.8) * 0.008;
  ctx.drawImage(off, (target.width - size) / 2, (target.height - size * breath) / 2 - hop * 0.15, size, size * breath);
}
