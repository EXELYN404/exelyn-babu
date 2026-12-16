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
const MINT = [16, 185, 129];
const LIGHT = [110, 231, 183];

let base = null;
let off = null;
let offCtx = null;
let imgData = null;
let dest = null;

const S = {
  gaze: { x: 0, y: 0 },
  manualUntil: 0,
  autoTarget: { x: 0, y: 0 },
  pupil: { x: 0, vx: 0, y: 0, vy: 0 },
  tilt: { x: 0, vx: 0 },
  hop: { x: 0, vx: 0 },
  blinkUntil: 0,
  nextBlink: 1800,
  blinkStep: 0,
  doubleBlink: false,
  action: 'idle',
  actionUntil: 0,
  nextAction: 2600,
  tiltBias: 0,
  gillBoost: 0,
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

export function setAxoTyping(value) {
  S.typing = Boolean(value);
}

export function setAxoHover(value) {
  S.hovering = Boolean(value);
}

export function pulseAxo() {
  S.hop.vx = 34;
  S.tilt.vx += 3;
}

function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function init() {
  base = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < AXO_ROWS.length; y += 1) {
    const row = AXO_ROWS[y];
    for (let x = 0; x < row.length; x += 1) {
      const index = CHARS.indexOf(row[x]);
      if (index < 0) continue;
      const [r, g, b] = hexToRgb(AXO_PALETTE[index]);
      const offset = (y * SIZE + x) * 4;
      base[offset] = r;
      base[offset + 1] = g;
      base[offset + 2] = b;
      base[offset + 3] = 255;
    }
  }
  off = document.createElement('canvas');
  off.width = SIZE;
  off.height = SIZE;
  offCtx = off.getContext('2d');
  imgData = offCtx.createImageData(SIZE, SIZE);
  dest = imgData.data;
}

const inBox = (x, y, x0, y0, x1, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const isGill = (x, y) => y >= 9 && y <= 32 && (x <= 18 || x >= 47);
const isHead = (x, y) => y >= 8 && y <= 33 && x >= 19 && x <= 46;
const isTail = (x, y) => y >= 38 && x >= 44;
const isEye = (x, y) => inBox(x, y, 24, 16, 31, 23) || inBox(x, y, 33, 16, 40, 23);

function paint(x, y, r, g, b) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  const offset = (y * SIZE + x) * 4;
  dest[offset] = r;
  dest[offset + 1] = g;
  dest[offset + 2] = b;
  dest[offset + 3] = 255;
}

function blit(target, dy = 0, breath = 1) {
  offCtx.putImageData(imgData, 0, 0);
  const ctx = target.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, target.width, target.height);
  if (target.width >= SIZE) {
    const baseSize = SIZE * Math.max(1, Math.floor(target.width / SIZE));
    const w = baseSize * (1 + (1 - breath) * 0.6);
    const h = baseSize * breath;
    ctx.drawImage(off, (target.width - w) / 2, (target.height - h) / 2 + dy, w, h);
  } else {
    const ratio = target.width / SIZE;
    const h = SIZE * ratio * breath;
    ctx.drawImage(off, 0, (target.height - h) / 2 + dy * ratio, target.width, h);
  }
}

function happyEyes() {
  for (const [x0] of [[24], [33]]) {
    for (let y = 16; y <= 23; y += 1) {
      for (let x = x0; x <= x0 + 6; x += 1) paint(x, y, BODY[0], BODY[1], BODY[2]);
    }
    paint(x0, 20, 235, 245, 250);
    paint(x0 + 1, 19, 235, 245, 250);
    paint(x0 + 2, 18, 235, 245, 250);
    paint(x0 + 3, 19, 235, 245, 250);
    paint(x0 + 4, 20, 235, 245, 250);
  }
}

function spring(part, target, stiffness, damping, dt) {
  const accel = (target - part.x) * stiffness - part.vx * damping;
  part.vx += accel * dt;
  part.x += part.vx * dt;
  return part.x;
}

function autonomous(now) {
  if (now > S.nextAction) {
    const options = ['lookL', 'lookR', 'lookUp', 'glanceDown', 'blink', 'tiltL', 'tiltR', 'hop', 'gill'];
    const pick = options[Math.floor(Math.random() * options.length)];
    S.action = pick;
    S.actionUntil = now + 900 + Math.random() * 900;
    S.nextAction = now + 4000 + Math.random() * 5000;
    S.autoTarget = { x: 0, y: 0 };
    S.tiltBias = 0;
    S.gillBoost = 0;
    if (pick === 'lookL') S.autoTarget = { x: -0.9, y: 0.15 };
    if (pick === 'lookR') S.autoTarget = { x: 0.9, y: 0.15 };
    if (pick === 'lookUp') S.autoTarget = { x: 0.15, y: -0.9 };
    if (pick === 'glanceDown') S.autoTarget = { x: 0, y: 0.9 };
    if (pick === 'blink') S.blinkUntil = now + 150;
    if (pick === 'tiltL') { S.tiltBias = -1; S.autoTarget = { x: -0.3, y: 0.1 }; }
    if (pick === 'tiltR') { S.tiltBias = 1; S.autoTarget = { x: 0.3, y: 0.1 }; }
    if (pick === 'hop') S.hop.vx = 26;
    if (pick === 'gill') S.gillBoost = 1;
  }
  if (now > S.actionUntil) {
    S.action = 'idle';
    S.autoTarget = { x: 0, y: 0 };
    S.tiltBias = 0;
    S.gillBoost = 0;
  }
}

export function drawAxo(target, state = 'idle', time = 0) {
  if (!base) init();
  const dt = clamp((time - S.last) / 1000, 0.008, 0.05) || 0.016;
  S.last = time;
  const t = time / 1000;
  const busy = state === 'thinking' || state === 'working';
  const celebrating = state === 'done';

  autonomous(time);

  if (time > S.nextBlink) {
    S.blinkUntil = time + (S.doubleBlink ? 230 : 130);
    S.nextBlink = time + 2200 + Math.random() * 4300;
    S.doubleBlink = !S.doubleBlink && Math.random() > 0.7;
  }
  const blinking = time < S.blinkUntil;
  const lid = blinking ? (time < S.blinkUntil - 80 ? 2 : 3) : 0;

  const manual = time < S.manualUntil;
  const aim = S.typing ? { x: 0, y: 0.95 } : manual ? S.gaze : S.autoTarget;
  const pupilX = spring(S.pupil, aim.x * 1.8, 170, 15, dt);
  const pupilY = spring(S.pupil, aim.y * 1.25, 170, 15, dt);
  const tilt = spring(S.tilt, aim.x * 0.55 + S.tiltBias * 0.9 + (S.hovering ? 0.45 : 0), 120, 11, dt);
  const hop = spring(S.hop, 0, 150, 10, dt);

  const wave = Math.sin(t * (busy ? 2.6 : 1.55));
  const bob = Math.round(wave * 1.1);
  const breath = 1 + Math.cos(t * (busy ? 2.6 : 1.55)) * (busy ? 0.02 : 0.015);
  const dy = wave * (busy ? 2.6 : 2) - hop * 0.12;

  const lookX = Math.round(pupilX);
  const lookY = Math.round(pupilY);
  const tiltX = Math.round(tilt);
  const gillSpeed = busy ? 5.2 : 3 + S.gillBoost * 2.4;

  dest.fill(0);
  for (let y = 0; y < SIZE; y += 1) {
    let gillWave = 0;
    if (isGill(0, y)) gillWave = Math.round(Math.sin(t * gillSpeed + y * 0.55) * (1.2 + S.gillBoost * 0.8));
    const tailWave = y >= 38 ? Math.round(Math.sin(t * 1.9 + (62 - y) * 0.22) * 2) : 0;
    for (let x = 0; x < SIZE; x += 1) {
      let sourceY = y - bob;
      if (isEye(x, y)) sourceY -= lookY;
      if (sourceY < 0 || sourceY >= SIZE) continue;
      let sourceX = x;
      if (isGill(x, y)) sourceX = x - gillWave;
      else if (isTail(x, y)) sourceX = x - tailWave;
      else if (isEye(x, y)) sourceX = x - tiltX - lookX;
      else if (isHead(x, y)) sourceX = x - tiltX;
      if (sourceX < 0 || sourceX >= SIZE) continue;
      const offset = (sourceY * SIZE + sourceX) * 4;
      if (base[offset + 3] === 0) continue;
      let r = base[offset];
      let g = base[offset + 1];
      let b = base[offset + 2];
      if (lid > 0 && isEye(x, y)) {
        const lidRow = lid === 2 ? 2 : 3;
        if (y < 17 + lidRow) { r = BODY[0]; g = BODY[1]; b = BODY[2]; }
      }
      if (busy && isGill(x, y)) {
        const mix = 0.16 + 0.12 * Math.sin(t * 4);
        r = Math.round(r + (MINT[0] - r) * mix);
        g = Math.round(g + (MINT[1] - g) * mix);
        b = Math.round(b + (MINT[2] - b) * mix);
      }
      paint(x, y, r, g, b);
    }
  }

  if (target.width >= 64) {
    if (celebrating) happyEyes();
    if (busy) {
      const count = state === 'thinking' ? 4 : 5;
      for (let i = 0; i < count; i += 1) {
        const angle = t * (state === 'thinking' ? 1.6 : 2.6) + (i * Math.PI * 2) / count;
        const radius = state === 'thinking' ? 17 : 15 + (i % 2) * 3;
        paint(32 + Math.cos(angle) * radius, 20 + Math.sin(angle) * radius * 0.5 + bob, LIGHT[0], LIGHT[1], LIGHT[2]);
      }
    }
    if (S.gillBoost > 0) {
      for (let i = 0; i < 2; i += 1) {
        paint(12 + i * 40, 12 + bob + Math.round(Math.sin(t * 6 + i) * 2), LIGHT[0], LIGHT[1], LIGHT[2]);
      }
    }
  }
  blit(target, dy, breath);
}
