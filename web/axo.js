// Pixel-art conversion of assets/axo-mascot-512.png (EXELYN mascot "Axo").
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
  '......a10afecef49885cdbcceccb88bec5658885bdcb4ba3111000a........',
  '........3111313c49888cedcccceeeec58888859cdedfcccefa003.........',
  '.........311103gc4888454455459955888885bcced113331111a..........',
  '............aa..fc85899998898888988858cdcdf.a101101a............',
  '.................fecb855588888855559bcccef....33.a3.............',
  '....11............gfeccbbb98899bbccccdef........................',
  '....2221123222222...ffeeeccccccdddddefg..00000..................',
  '....24223a3344442.....feeeddddddcddeece.00...00.................',
  '....6ddecccdeecc6....fbcdddccddeedcc98440.....00................',
  '....4a1ccceffffge2..f458bcccdddccb8589720...00.0................',
  '....4e11efffffffe2.g44c5559bbbb85588896204000..0................',
  '....4d01adefffffe2.64cb5888555888888596202...400................',
  '....2daf31afffffe4b4bc49888888888889b5542024222b....gc4224e.....',
  '....2effffffefffe249bc4b888888888885ec4bb224b4cb...d2111111e....',
  '....2effffffddeed454eb4b888888888885cfb545c4c4cf..41125c224f....',
  '.....46beeeefecde44be4498888888888889eeb9948bdf..4114ccb2c......',
  '........ebccee6442cce4888888888888888cefcccdff..4126bbc17.......',
  '.........fecc8cbbcdfe4b88888888888885bcffffg..e2226b4e22g.......',
  '..........gfdccefff.d4b88888888888888bceff.fd4222b74cb1d........',
  '.............f......d4b888888888888888cec4222224d849e22g........',
  '....................e49888888888888889cefdb4bbcb444cc2c.........',
  '....................f48888888888888888ceeccbb74444be22f.........',
  '....................gb4988888888888889ceec45589989ec2b..........',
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
const ACCENT = [250, 250, 250];
const MINT = [16, 185, 129];

let base = null;
let off = null;
let offCtx = null;
let imgData = null;
let dest = null;

const gaze = { x: 0, y: 0 };
let clickPulse = 0;
let nextBlink = 2200;
let blinkUntil = 0;
let doubleBlink = false;
let nextTwitch = 3000;
let twitchUntil = 0;

export function setAxoGaze(x, y) {
  gaze.x = Math.max(-1, Math.min(1, x));
  gaze.y = Math.max(-1, Math.min(1, y));
}

export function pulseAxo(time) {
  clickPulse = (time || performance.now()) + 900;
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
const isGill = (x, y) => y >= 10 && y <= 31 && (x <= 18 || x >= 47);
const isHead = (x, y) => y >= 9 && y <= 32 && x >= 19 && x <= 46;
const isTail = (x, y) => y >= 38 && x >= 44;
const isEye = (x, y) => inBox(x, y, 25, 17, 31, 23) || inBox(x, y, 33, 17, 39, 23);
const isBadge = (x, y) => inBox(x, y, 40, 30, 53, 39);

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

function drawHappyEyes() {
  for (const [x0, x1] of [[25, 31], [33, 39]]) {
    for (let y = 17; y <= 23; y += 1) {
      for (let x = x0; x <= x1; x += 1) paint(x, y, BODY[0], BODY[1], BODY[2]);
    }
    paint(x0, 21, 235, 245, 250);
    paint(x0 + 1, 20, 235, 245, 250);
    paint(x0 + 2, 19, 235, 245, 250);
    paint(x0 + 3, 20, 235, 245, 250);
    paint(x0 + 4, 21, 235, 245, 250);
  }
}

export function drawAxo(canvas, state = 'idle', time = 0) {
  if (!base) init();
  const t = time / 1000;
  const busy = state === 'thinking' || state === 'working';
  const celebrating = state === 'done' || time < clickPulse;
  const hop = time < clickPulse ? Math.sin(((clickPulse - time) / 900) * Math.PI) * 7 : 0;
  const speed = busy ? 3.1 : 1.75;
  const wave = Math.sin(t * speed);
  const bob = Math.round(wave * (busy ? 1.3 : 0.9));
  const breath = 1 + Math.cos(t * speed) * (busy ? 0.02 : 0.014);
  const dy = wave * (busy ? 3 : 2.1) - hop;

  if (time > nextBlink) {
    blinkUntil = time + (doubleBlink ? 210 : 110);
    nextBlink = time + 2500 + Math.random() * 2500;
    doubleBlink = !doubleBlink && Math.random() > 0.7;
  }
  const blinking = time < blinkUntil;
  if (time > nextTwitch) { twitchUntil = time + 240; nextTwitch = time + 3000 + Math.random() * 3500; }
  const twitch = time < twitchUntil ? 1.9 : 1;

  const lookX = Math.round(gaze.x * 2.4);
  const lookY = Math.round(gaze.y * 1.4);
  const headSway = Math.round(Math.sin(t * 0.6) * 1.1);

  dest.fill(0);
  for (let y = 0; y < SIZE; y += 1) {
    let gillWave = 0;
    if (isGill(0, y)) gillWave = Math.round(Math.sin(t * (busy ? 5.4 : 3.2) + y * 0.55) * 1.5 * twitch);
    const tailWave = y >= 38 ? Math.round(Math.sin(t * 2.1 + (62 - y) * 0.22) * 2.1 * twitch) : 0;
    for (let x = 0; x < SIZE; x += 1) {
      let sourceY = y - bob;
      if (isEye(x, y)) sourceY -= lookY;
      if (sourceY < 0 || sourceY >= SIZE) continue;
      let sourceX = x;
      if (isGill(x, y)) sourceX = x - gillWave;
      else if (isTail(x, y)) sourceX = x - tailWave;
      else if (isEye(x, y)) sourceX = x - headSway - lookX;
      else if (isHead(x, y)) sourceX = x - headSway;
      if (sourceX < 0 || sourceX >= SIZE) continue;
      const offset = (sourceY * SIZE + sourceX) * 4;
      if (base[offset + 3] === 0) continue;
      let r = base[offset];
      let g = base[offset + 1];
      let b = base[offset + 2];
      if (blinking && isEye(x, y)) { [r, g, b] = BODY; }
      if (state === 'working' && isGill(x, y)) {
        const mix = 0.18 + 0.14 * Math.sin(t * 4);
        r = Math.round(r + (MINT[0] - r) * mix);
        g = Math.round(g + (MINT[1] - g) * mix);
        b = Math.round(b + (MINT[2] - b) * mix);
      }
      if (celebrating && isBadge(x, y) && Math.sin(t * 6) > 0) { r = MINT[0]; g = MINT[1]; b = MINT[2]; }
      paint(x, y, r, g, b);
    }
  }

  if (canvas.width >= 64) {
    if (celebrating) drawHappyEyes();
    if (state === 'thinking') {
      const step = Math.floor(t * 2.6) % 4;
      for (let i = 0; i < 3; i += 1) {
        paint(26 + i * 4, 5 + bob, i < step ? 250 : 90, i < step ? 250 : 90, i < step ? 252 : 96);
      }
      for (let i = 0; i < 4; i += 1) {
        const angle = t * 1.6 + (i * Math.PI) / 2;
        const sx = Math.round(50 + Math.cos(angle) * 9);
        const sy = Math.round(14 + Math.sin(angle) * 5) + bob;
        paint(sx, sy, ACCENT[0], ACCENT[1], ACCENT[2]);
      }
    }
    if (busy) {
      for (let i = 0; i < 4; i += 1) {
        const phase = (t * 0.5 + i * 0.25) % 1;
        const sx = 12 + Math.round(Math.sin(t * 3 + i * 1.7) * 4) + i;
        const sy = 34 - Math.round(phase * 12);
        const fade = 1 - phase;
        paint(sx, sy, Math.round(160 + 90 * fade), Math.round(160 + 90 * fade), Math.round(165 + 85 * fade));
      }
    }
    const bubbles = busy ? 2 : 1;
    for (let i = 0; i < bubbles; i += 1) {
      const phase = (t * (busy ? 0.3 : 0.12) + i * 0.45) % 1;
      const bx = 12 + i * 20 + Math.round(Math.sin(t * 1.6 + i) * 2);
      const by = 60 - Math.round(phase * 46);
      const fade = 1 - phase;
      paint(bx, by, Math.round(120 + 100 * fade), Math.round(150 + 90 * fade), Math.round(160 + 80 * fade));
    }
  }
  blit(canvas, dy, breath);
}
