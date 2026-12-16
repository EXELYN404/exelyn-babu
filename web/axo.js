// EXELYN mascot "Axo" — 2.5D vector rig drawn on canvas at 60fps.
// No images, no pixel matrices: bezier shapes, gradients and spring physics only.

const W = 100;

const COLORS = {
  bodyTop: '#313845',
  bodyMid: '#262C37',
  bodyBottom: '#191D25',
  outline: '#13161C',
  cyan: '#2DD4BF',
  cyanDeep: '#38BDF8',
  eyeDark: '#0B2326',
  eyeIris: '#1E6F6A',
  white: '#F4FFFD',
};

const S = {
  gaze: { x: 0, y: 0 },
  manualUntil: 0,
  autoTarget: { x: 0, y: 0 },
  look: { x: 0, vx: 0, y: 0, vy: 0 },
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
export function pulseAxo() { S.hop.vx = 24; S.tilt.vx += 1.8; }

function spring(part, target, stiffness, damping, dt) {
  part.vx += ((target - part.x) * stiffness - part.vx * damping) * dt;
  part.x += part.vx * dt;
  return part.x;
}

function bodyGradient(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, COLORS.bodyTop);
  g.addColorStop(0.55, COLORS.bodyMid);
  g.addColorStop(1, COLORS.bodyBottom);
  return g;
}

function drawTail(ctx, t, hop) {
  const sway = Math.sin(t * 2.0) * 3;
  const sway2 = Math.sin(t * 2.0 + 0.9) * 4;
  ctx.save();
  ctx.translate(0, hop);
  ctx.beginPath();
  ctx.moveTo(58, 72);
  ctx.bezierCurveTo(72, 80 + sway, 84, 84 + sway2, 94, 78 + sway2);
  ctx.bezierCurveTo(84, 90 + sway2, 70, 90 + sway, 56, 84);
  ctx.closePath();
  ctx.fillStyle = bodyGradient(ctx, 58, 72, 94, 80);
  ctx.fill();
  ctx.strokeStyle = COLORS.outline;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(91, 79 + sway2);
  ctx.quadraticCurveTo(96, 79 + sway2, 97, 73 + sway2);
  ctx.strokeStyle = COLORS.cyan;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

function drawBody(ctx, t, breath, hop) {
  ctx.save();
  ctx.translate(50, 74 + hop);
  ctx.scale(1 - breath * 0.4, 1 + breath);
  ctx.translate(-50, -74);

  const armSway = Math.sin(t * 2.4 + 0.5) * 1.8;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(50 + side * 14, 58);
    ctx.quadraticCurveTo(50 + side * 22, 70 + armSway * 0.3, 50 + side * 20, 82 + armSway);
    ctx.strokeStyle = bodyGradient(ctx, 50, 58, 50 + side * 22, 82);
    ctx.lineWidth = 8.5;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(50 + side * 20, 84 + armSway, 5.6, 5, 0, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.bodyMid;
    ctx.fill();
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.moveTo(50, 52);
  ctx.bezierCurveTo(69, 52, 74, 68, 70, 84);
  ctx.bezierCurveTo(66, 96, 34, 96, 30, 84);
  ctx.bezierCurveTo(26, 68, 31, 52, 50, 52);
  ctx.closePath();
  ctx.fillStyle = bodyGradient(ctx, 34, 52, 68, 96);
  ctx.fill();
  ctx.strokeStyle = COLORS.outline;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(50, 76, 12.5, 13, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(58, 66, 80, 0.45)';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(40, 64, 7, 10, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.fill();

  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(50 + side * 9, 93, 7.5, 4, 0, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.bodyMid;
    ctx.fill();
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
}

function drawGill(ctx, x, y, angle, length, phase, side) {
  const sway = Math.sin(phase) * 0.16;
  const a = angle + sway;
  const tipX = x + Math.cos(a) * length;
  const tipY = y + Math.sin(a) * length - Math.sin(phase * 1.4) * 2.4;
  const nx = Math.cos(a + Math.PI / 2);
  const ny = Math.sin(a + Math.PI / 2);
  ctx.beginPath();
  ctx.moveTo(x + nx * 2.2, y + ny * 2.2);
  ctx.quadraticCurveTo((x + tipX) / 2 + nx * 5, (y + tipY) / 2 + ny * 5 - 2, tipX, tipY);
  ctx.quadraticCurveTo((x + tipX) / 2 - nx * 2.5, (y + tipY) / 2 - ny * 2.5 - 1, x - nx * 2.2, y - ny * 2.2);
  ctx.closePath();
  const g = ctx.createLinearGradient(x, y, tipX, tipY);
  g.addColorStop(0, COLORS.cyanDeep);
  g.addColorStop(1, COLORS.cyan);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + side * 1.5, y);
  ctx.quadraticCurveTo((x + tipX) / 2, (y + tipY) / 2 - 2, tipX, tipY);
  ctx.strokeStyle = 'rgba(244, 255, 253, 0.35)';
  ctx.lineWidth = 0.7;
  ctx.stroke();
}

function drawHead(ctx, t, tilt, hop, lookX, lookY, blink, state) {
  const cx = 50 + tilt * 1.8;
  const cy = 34 + hop + Math.sin(t * 2.4 + 0.6) * 0.6;
  const parallax = tilt * 0.5;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt * 0.02);

  const headGrad = ctx.createRadialGradient(-8, -10, 4, 0, 4, 30);
  headGrad.addColorStop(0, '#3B4453');
  headGrad.addColorStop(0.55, COLORS.bodyTop);
  headGrad.addColorStop(1, COLORS.bodyBottom);

  ctx.beginPath();
  ctx.ellipse(0, 0, 23, 20, 0, 0, Math.PI * 2);
  ctx.fillStyle = headGrad;
  ctx.fill();
  ctx.strokeStyle = COLORS.outline;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(0, 8, 15.5, 11, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(58, 66, 80, 0.35)';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(-8, -10, 8.5, 5.5, -0.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.fill();

  for (let i = 0; i < 3; i += 1) {
    const phase = t * 1.9 + i * 0.9;
    drawGill(ctx, -20, -6 + i * 6, Math.PI + 0.45 - i * 0.35, 16, phase, -1);
    drawGill(ctx, 20, -6 + i * 6, -0.45 + i * 0.35, 16, phase + 0.8, 1);
  }

  const happy = state === 'done';
  for (const side of [-1, 1]) {
    const ex = side * 8 + parallax;
    ctx.save();
    ctx.translate(ex, -1);
    ctx.scale(1, 1 - blink * 0.92);
    if (happy) {
      ctx.strokeStyle = COLORS.cyan;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-5, 1.5);
      ctx.quadraticCurveTo(0, -4.5, 5, 1.5);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.ellipse(0, 0, 6.2, 6.6, 0, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.eyeDark;
      ctx.fill();
      const iris = ctx.createRadialGradient(lookX * 1.4, lookY * 1.2, 1, 0, 0, 6.5);
      iris.addColorStop(0, COLORS.cyan);
      iris.addColorStop(0.5, COLORS.eyeIris);
      iris.addColorStop(1, '#0A1A1D');
      ctx.beginPath();
      ctx.ellipse(lookX * 1.5, lookY * 1.4, 4.4, 4.7, 0, 0, Math.PI * 2);
      ctx.fillStyle = iris;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(lookX * 1.5 - 1.6, lookY * 1.4 - 1.8, 1.5, 1.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.white;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(lookX * 1.5 + 1.4, lookY * 1.4 + 1.6, 0.7, 0.7, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fill();
    }
    ctx.restore();
  }

  ctx.beginPath();
  ctx.moveTo(-6, 9);
  ctx.quadraticCurveTo(0, 14.5, 6, 9);
  ctx.strokeStyle = COLORS.outline;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-2.5, 11.6);
  ctx.quadraticCurveTo(0, 12.8, 2.5, 11.6);
  ctx.strokeStyle = 'rgba(45, 212, 191, 0.5)';
  ctx.lineWidth = 1;
  ctx.stroke();

  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * 14, 5, 4.2, 2.5, side * 0.25, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(45, 212, 191, 0.16)';
    ctx.fill();
  }

  ctx.restore();
}

export function drawAxo(canvas, state = 'idle', time = 0) {
  const dt = clamp((time - S.last) / 1000, 0.008, 0.05) || 0.016;
  S.last = time;
  const t = time / 1000;
  const busy = state === 'thinking' || state === 'working';

  if (time > S.nextGlance) {
    const dirs = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0.2, y: -1 }, { x: 0, y: 1 }, { x: 0, y: 0 }];
    S.autoTarget = dirs[Math.floor(Math.random() * dirs.length)];
    S.glanceUntil = time + 900 + Math.random() * 900;
    S.nextGlance = time + 2600 + Math.random() * 2400;
  }
  if (time > S.glanceUntil) S.autoTarget = { x: 0, y: 0 };

  if (time > S.nextMicro) {
    const kinds = ['hop', 'tilt', 'shimmer'];
    S.microKind = kinds[Math.floor(Math.random() * kinds.length)];
    S.microUntil = time + 700 + Math.random() * 500;
    S.nextMicro = time + 5000 + Math.random() * 5000;
    if (S.microKind === 'hop') S.hop.vx = 16;
    if (S.microKind === 'tilt') S.tilt.vx += 1.4;
  }
  if (time > S.microUntil) S.microKind = '';

  if (time > S.nextBlink) {
    S.blinkStart = time;
    S.nextBlink = time + 2500 + Math.random() * 3000;
    S.doubleBlink = Math.random() > 0.7;
  }
  let blink = 0;
  const elapsed = time - S.blinkStart;
  if (S.blinkStart > 0 && elapsed < 150) blink = elapsed < 70 ? 0.55 : 1;
  else if (S.doubleBlink && elapsed > 200 && elapsed < 330) blink = 0.8;
  else if (S.doubleBlink && elapsed > 330) S.doubleBlink = false;

  const manual = time < S.manualUntil;
  const aim = S.typing ? { x: 0, y: 1 } : manual ? S.gaze : S.autoTarget;
  const lookX = clamp(spring(S.look, aim.x * 1.6, 170, 14, dt), -1.6, 1.6);
  const lookY = clamp(spring(S.look, aim.y * 1.1, 170, 14, dt), -1.1, 1.1);
  const tilt = spring(S.tilt, aim.x * 0.9 + (S.hovering ? 0.8 : 0) + (S.microKind === 'tilt' ? 1.1 : 0), 120, 10, dt);
  const hop = spring(S.hop, 0, 150, 9, dt) * -0.18;
  const breath = Math.sin(t * 2.4) * (busy ? 0.02 : 0.014);
  const shimmer = S.microKind === 'shimmer' ? 1.6 : 1;

  const size = canvas.width;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  const scale = size / W;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.lineJoin = 'round';

  const bodyY = Math.sin(t * 2.4) * 0.8;
  drawTail(ctx, t, hop + bodyY * 0.3);
  ctx.save();
  ctx.translate(0, bodyY);
  drawBody(ctx, t, breath, hop);
  ctx.restore();
  drawHead(ctx, t * shimmer, tilt, hop + bodyY * 0.6, lookX, lookY, blink, state);

  if (busy) {
    for (let i = 0; i < 4; i += 1) {
      const angle = t * 1.8 + (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(50 + Math.cos(angle) * 34, 30 + Math.sin(angle) * 16, 1.4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(45, 212, 191, 0.85)';
      ctx.fill();
    }
  }
}
