// EXELYN mascot — the studio illustration is the visual source. The bitmap is
// cleaned once on an offscreen canvas (white matte removed, held props erased and
// inpainted with skin) and then rigged: breathing body, live overlaid eyes,
// gill/tail shimmer, autonomous micro-behaviour.

const SRC = 512;
const EYES = [
  { x: 189, y: 189, r: 19 },
  { x: 288, y: 182, r: 19 },
];
const GILL_L = { x: 52, y: 55, w: 130, h: 250 };
const GILL_R = { x: 330, y: 55, w: 140, h: 250 };
const TAIL = { x: 300, y: 255, w: 170, h: 145 };

const SKIN = '#3B434E';
const SOCKET = '#0B0E14';
const IRIS = '#38BDF8';
const IRIS_DEEP = '#0E7C8C';

const S = {
  gaze: { x: 0, y: 0 },
  manualUntil: 0,
  autoTarget: { x: 0, y: 0 },
  look: { x: 0, vx: 0, y: 0, vy: 0 },
  tilt: { x: 0, vx: 0 },
  hop: { x: 0, vx: 0 },
  blinkStart: -1,
  nextBlink: 2200,
  doubleBlink: false,
  nextGlance: 2600,
  glanceUntil: 0,
  nextMicro: 6000,
  microUntil: 0,
  microKind: '',
  typing: false,
  hovering: false,
  last: 0,
};

let sprite = null;
let spriteLoading = false;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function setAxoGaze(x, y) {
  S.gaze.x = clamp(x, -1, 1);
  S.gaze.y = clamp(y, -1, 1);
  S.manualUntil = performance.now() + 2400;
}

export function setAxoTyping(value) { S.typing = Boolean(value); }
export function setAxoHover(value) { S.hovering = Boolean(value); }
export function pulseAxo() { S.hop.vx = 26; S.tilt.vx += 1.8; }

function spring(part, target, stiffness, damping, dt) {
  part.vx += ((target - part.x) * stiffness - part.vx * damping) * dt;
  part.x += part.vx * dt;
  return part.x;
}

function cleanSprite(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = frame.data;
  const w = canvas.width;
  const h = canvas.height;
  const mask = new Uint8Array(w * h);

  const inBox = (x, y, x0, y0, x1, y1) => x >= x0 && x < x1 && y >= y0 && y < y1;

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      const min = Math.min(r, g, b);

      if (min > 235) {
        px[i + 3] = 0;
        continue;
      }
      if (min > 214) {
        px[i + 3] = Math.round(px[i + 3] * ((235 - min) / 21));
      }

      const inTablet = inBox(x, y, 74, 244, 180, 332);
      const inBadge = inBox(x, y, 310, 238, 380, 310);
      if (inTablet || inBadge) mask[y * w + x] = 1;
    }
  }

  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i]) px[i * 4 + 3] = 0;
  }

  ctx.putImageData(frame, 0, 0);
  drawHands(ctx);
  return canvas;
}

function drawHands(ctx) {
  const palm = (cx, cy, rx, ry, rot) => {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2);
    ctx.fillStyle = SKIN;
    ctx.fill();
    ctx.strokeStyle = '#151921';
    ctx.lineWidth = 2.6;
    ctx.stroke();
  };
  const arm = (x0, y0, x1, y1) => {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + 6, x1, y1);
    ctx.strokeStyle = '#151921';
    ctx.lineWidth = 30;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.strokeStyle = SKIN;
    ctx.lineWidth = 25;
    ctx.stroke();
  };

  arm(200, 302, 162, 330);
  palm(154, 334, 19, 14, -0.3);
  for (let i = 0; i < 3; i += 1) {
    ctx.beginPath();
    ctx.ellipse(139 - i * 3, 325 + i * 9, 10, 6, -0.55 + i * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = SKIN;
    ctx.fill();
    ctx.strokeStyle = '#151921';
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }

  arm(300, 300, 340, 318);
  palm(348, 322, 18, 13, 0.28);
  for (let i = 0; i < 3; i += 1) {
    ctx.beginPath();
    ctx.ellipse(361 + i * 3, 312 + i * 9, 9.4, 5.8, 0.5 - i * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = SKIN;
    ctx.fill();
    ctx.strokeStyle = '#151921';
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }
}

function ensureSprite() {
  if (sprite || spriteLoading) return;
  spriteLoading = true;
  const img = new window.Image();
  img.decoding = 'async';
  img.onload = () => { sprite = cleanSprite(img); };
  img.onerror = () => { spriteLoading = false; };
  img.src = '/assets/exelyn-axolotl.png';
}

function baseTransform(ctx, size, breath, tilt, hop) {
  const s = size / SRC;
  ctx.translate(size / 2, size * 0.99 + hop);
  ctx.rotate((tilt * Math.PI) / 180);
  ctx.scale(s, s * (1 + breath));
  ctx.translate(-256, -508);
}

function drawSprite(ctx, size, breath, tilt, hop) {
  ctx.save();
  baseTransform(ctx, size, breath, tilt, hop);
  ctx.drawImage(sprite, 0, 0);
  ctx.restore();
}

function drawRegionPulse(ctx, size, region, amount, breath, tilt, hop) {
  if (!amount) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect((region.x / SRC) * size, (region.y / SRC) * size, (region.w / SRC) * size, (region.h / SRC) * size);
  ctx.clip();
  baseTransform(ctx, size, breath, tilt, hop);
  const cx = region.x + region.w / 2;
  const cy = region.y + region.h / 2;
  ctx.translate(cx, cy);
  ctx.scale(1 + amount, 1 + amount * 0.8);
  ctx.translate(-cx, -cy);
  ctx.drawImage(sprite, 0, 0);
  ctx.restore();
}

function drawEye(ctx, eye, lookX, lookY, blink) {
  const r = eye.r;
  ctx.save();
  ctx.translate(eye.x, eye.y);

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = SOCKET;
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r - 0.6, 0, Math.PI * 2);
  ctx.clip();

  const ox = lookX * r * 0.26;
  const oy = lookY * r * 0.22;
  const iris = ctx.createRadialGradient(ox - 3, oy - 4, 2, ox, oy, r);
  iris.addColorStop(0, '#8CF4FF');
  iris.addColorStop(0.45, IRIS);
  iris.addColorStop(1, IRIS_DEEP);
  ctx.beginPath();
  ctx.arc(ox, oy, r * 0.78, 0, Math.PI * 2);
  ctx.fillStyle = iris;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(ox, oy, r * 0.4, 0, Math.PI * 2);
  ctx.fillStyle = SOCKET;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(ox - r * 0.3, oy - r * 0.34, r * 0.24, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(ox + r * 0.32, oy + r * 0.34, r * 0.1, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fill();

  if (blink > 0) {
    const lidH = r * 2 * blink;
    ctx.beginPath();
    ctx.rect(-r - 1, -r - 1, r * 2 + 2, lidH + 1);
    ctx.fillStyle = SKIN;
    ctx.fill();
    if (blink > 0.9) {
      ctx.beginPath();
      ctx.moveTo(-r, -r + lidH);
      ctx.quadraticCurveTo(0, -r + lidH + 3, r, -r + lidH);
      ctx.strokeStyle = '#151921';
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }
  ctx.restore();
  ctx.restore();
}

export function drawAxo(canvas, state = 'idle', time = 0) {
  ensureSprite();
  const dt = clamp((time - S.last) / 1000, 0.008, 0.05) || 0.016;
  S.last = time;
  const t = time / 1000;
  const busy = state === 'thinking' || state === 'working';

  if (time > S.nextGlance) {
    const dirs = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0.2, y: -1 }, { x: 0, y: 1 }, { x: 0, y: 0 }];
    S.autoTarget = dirs[Math.floor(Math.random() * dirs.length)];
    S.glanceUntil = time + 1000 + Math.random() * 900;
    S.nextGlance = time + 2500 + Math.random() * 2200;
  }
  if (time > S.glanceUntil) S.autoTarget = { x: 0, y: 0 };

  if (time > S.nextMicro) {
    const kinds = ['hop', 'tilt', 'shimmer'];
    S.microKind = kinds[Math.floor(Math.random() * kinds.length)];
    S.microUntil = time + 800 + Math.random() * 500;
    S.nextMicro = time + 6000 + Math.random() * 5000;
    if (S.microKind === 'hop') S.hop.vx = 16;
    if (S.microKind === 'tilt') S.tilt.vx += 1.4;
  }
  if (time > S.microUntil) S.microKind = '';

  if (time > S.nextBlink) {
    S.blinkStart = time;
    S.nextBlink = time + 2500 + Math.random() * 3000;
    S.doubleBlink = Math.random() > 0.68;
  }
  let blink = 0;
  const elapsed = time - S.blinkStart;
  if (S.blinkStart > 0 && elapsed < 140) blink = elapsed < 65 ? 0.55 : 1;
  else if (S.doubleBlink && elapsed > 195 && elapsed < 330) blink = 0.9;
  else if (S.doubleBlink && elapsed > 330) S.doubleBlink = false;

  const manual = time < S.manualUntil;
  const aim = S.typing ? { x: 0, y: 1 } : manual ? S.gaze : S.autoTarget;
  const lookX = clamp(spring(S.look, aim.x * 1.8, 150, 13, dt), -1.8, 1.8);
  const lookY = clamp(spring(S.look, aim.y * 1.2, 150, 13, dt), -1.2, 1.2);
  const tilt = spring(S.tilt, aim.x * 1.4 + (S.hovering ? 0.8 : 0) + (S.microKind === 'tilt' ? 1.1 : 0), 90, 9, dt);
  const hop = spring(S.hop, 0, 140, 8.5, dt) * -0.16;
  const breath = Math.sin(t * 2.4) * 0.0125;
  const sway = Math.sin(t * 1.1) * 0.5;

  const size = canvas.width;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  if (!sprite) return;

  const gillWave = Math.sin(t * 2.2) * 0.006 + (S.microKind === 'shimmer' ? 0.012 : 0);
  drawSprite(ctx, size, breath, tilt + sway, hop);
  drawRegionPulse(ctx, size, GILL_L, gillWave, breath, tilt + sway, hop);
  drawRegionPulse(ctx, size, GILL_R, gillWave, breath, tilt + sway, hop);
  drawRegionPulse(ctx, size, TAIL, Math.sin(t * 1.6) * 0.008, breath, tilt + sway, hop);

  ctx.save();
  baseTransform(ctx, size, breath, tilt + sway, hop);
  for (const eye of EYES) drawEye(ctx, eye, lookX, lookY, blink);
  ctx.restore();

  if (busy) {
    const s = size / SRC;
    for (let i = 0; i < 5; i += 1) {
      const angle = t * 1.7 + (i * Math.PI * 2) / 5;
      ctx.beginPath();
      ctx.arc((230 + Math.cos(angle) * 150) * s, (120 + Math.sin(angle) * 70) * s, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 232, 225, 0.8)';
      ctx.fill();
    }
  }
}
