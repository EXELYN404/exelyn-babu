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
const GILL_TINT = [56, 189, 248];

let base = null;
let off = null;
let offCtx = null;
let imgData = null;
let dest = null;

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

function isGill(x, y) {
  return y >= 10 && y <= 31 && (x <= 18 || x >= 47);
}

function isHead(x, y) {
  return y >= 9 && y <= 32 && x >= 19 && x <= 46;
}

function isTail(x, y) {
  return y >= 38 && x >= 44;
}

function isEye(x, y) {
  return inBox(x, y, 25, 17, 31, 23) || inBox(x, y, 33, 17, 39, 23);
}

function isBadge(x, y) {
  return inBox(x, y, 40, 30, 53, 39);
}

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
  const scale = Math.max(1, Math.floor(target.width / SIZE));
  if (target.width >= SIZE) {
    const base = SIZE * scale;
    const w = base * (1 + (1 - breath) * 0.6);
    const h = base * breath;
    ctx.drawImage(off, (target.width - w) / 2, (target.height - h) / 2 + dy, w, h);
  } else {
    const ratio = target.width / SIZE;
    const w = target.width;
    const h = SIZE * ratio * breath;
    ctx.drawImage(off, 0, (target.height - h) / 2 + dy * ratio, w, h);
  }
}

export function drawAxo(canvas, state = 'idle', time = 0) {
  if (!base) init();
  const t = time / 1000;
  const busy = state === 'thinking' || state === 'working';
  const speed = busy ? 3.2 : 1.9;
  const bobFloat = Math.sin(t * speed);
  const bob = Math.round(bobFloat * (busy ? 1.4 : 1));
  const breath = 1 + Math.cos(t * speed) * 0.014;
  const dy = bobFloat * (busy ? 3.2 : 2.2);
  const blinkCycle = t % 3.8;
  const blinking = (blinkCycle > 3.5 && blinkCycle < 3.62) || (blinkCycle > 3.68 && blinkCycle < 3.8);
  const flick = (t % 6.5) < 0.5 ? 2.1 : 1;
  const look = Math.round(Math.sin(t * 0.9) * 1.2);
  const headSway = Math.round(Math.sin(t * 0.7) * 1.1);

  dest.fill(0);
  for (let y = 0; y < SIZE; y += 1) {
    let wave = 0;
    if (isGill(0, y)) wave = Math.round(Math.sin(t * (busy ? 5.2 : 3.1) + y * 0.55) * 1.4);
    let tailWave = 0;
    if (y >= 38) tailWave = Math.round(Math.sin(t * 2.2 + (62 - y) * 0.22) * 2.2 * flick);
    for (let x = 0; x < SIZE; x += 1) {
      const sourceY = y - bob;
      if (sourceY < 0 || sourceY >= SIZE) continue;
      let sourceX = x;
      if (isGill(x, y)) sourceX = x - wave;
      else if (isTail(x, y)) sourceX = x - tailWave;
      else if (isEye(x, y)) sourceX = x - headSway - look;
      else if (isHead(x, y)) sourceX = x - headSway;
      if (sourceX < 0 || sourceX >= SIZE) continue;
      const offset = (sourceY * SIZE + sourceX) * 4;
      if (base[offset + 3] === 0) continue;
      let r = base[offset];
      let g = base[offset + 1];
      let b = base[offset + 2];

      if (blinking && isEye(x, y)) { [r, g, b] = BODY; }
      if (state === 'working' && isGill(x, y)) {
        const mix = 0.22 + 0.18 * Math.sin(t * 4);
        r = Math.round(r + (GILL_TINT[0] - r) * mix);
        g = Math.round(g + (GILL_TINT[1] - g) * mix);
        b = Math.round(b + (GILL_TINT[2] - b) * mix);
      }
      if (state === 'done' && isBadge(x, y) && Math.sin(t * 5) > 0.2) {
        r = 52; g = 211; b = 153;
      }
      paint(x, y, r, g, b);
    }
  }

  if (canvas.width >= 64) {
    if (state === 'thinking') {
      const step = Math.floor(t * 2.5) % 4;
      for (let i = 0; i < 3; i += 1) {
        const on = i < step;
        paint(27 + i * 4, 6 + bob, on ? 56 : 32, on ? 189 : 90, on ? 248 : 130);
      }
    }
    const bubbleCount = busy ? 3 : 1;
    const bubbleSpeed = busy ? 0.28 : 0.12;
    for (let i = 0; i < bubbleCount; i += 1) {
      const phase = (t * bubbleSpeed + i * 0.37) % 1;
      const bx = 12 + i * 18 + Math.round(Math.sin(t * 1.6 + i) * 2);
      const by = 60 - Math.round(phase * 46);
      const fade = 1 - phase;
      paint(bx, by, Math.round(60 + 60 * fade), Math.round(150 + 60 * fade), Math.round(200 + 40 * fade));
    }
    if (state === 'idle' && Math.sin(t * 1.1) > 0.85) {
      paint(52, 12 + bob, 112, 203, 177);
    }
  }
  blit(canvas, dy, breath);
}
