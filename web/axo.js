// EXELYN mascot "Axo" — vector rig built to the reference blueprint (220x220 viewBox).
// Smooth cubic beziers, sample-matched palette, continuous spring + sine motion.

const VB = 220;

const C = {
  outline: '#11151C',
  skin: '#2B303A',
  skinLight: '#39404D',
  skinDark: '#1E222A',
  belly: '#363C48',
  gillStalk: '#181D26',
  gillTip: '#38E8E1',
  gillBase: '#14B8A6',
  irisRing: '#38BDF8',
  irisRing2: '#22D3EE',
  pupil: '#0B0E14',
  white: '#FFFFFF',
};

const S = {
  gaze: { x: 0, y: 0 },
  manualUntil: 0,
  autoTarget: { x: 0, y: 0 },
  look: { x: 0, vx: 0, y: 0, vy: 0 },
  tilt: { x: 0, vx: 0 },
  hop: { x: 0, vx: 0 },
  blinkStart: -1,
  nextBlink: 2300,
  doubleBlink: false,
  nextGlance: 2600,
  glanceUntil: 0,
  nextMicro: 6200,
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

function skinFill(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, C.skinLight);
  g.addColorStop(0.4, C.skin);
  g.addColorStop(1, C.skinDark);
  return g;
}

function paint(ctx, fill, lineWidth = 3) {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = C.outline;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawShadow(ctx) {
  ctx.beginPath();
  ctx.ellipse(110, 205, 48, 7, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.fill();
}

function drawTail(ctx, t) {
  const sway = Math.sin(t * 1.7) * 0.05;
  ctx.save();
  ctx.translate(136, 176);
  ctx.rotate(sway);
  ctx.translate(-136, -176);

  ctx.beginPath();
  ctx.moveTo(128, 158);
  ctx.bezierCurveTo(158, 186, 196, 176, 200, 138);
  ctx.bezierCurveTo(204, 162, 178, 196, 134, 186);
  ctx.closePath();
  paint(ctx, '#3C434F', 3);

  ctx.beginPath();
  ctx.moveTo(132, 162);
  ctx.bezierCurveTo(158, 180, 186, 166, 194, 140);
  ctx.bezierCurveTo(190, 162, 168, 186, 138, 180);
  ctx.closePath();
  paint(ctx, skinFill(ctx, 136, 174, 188, 150), 2.6);

  for (let i = 0; i < 3; i += 1) {
    ctx.beginPath();
    ctx.moveTo(150 + i * 12, 186 - i * 4);
    ctx.quadraticCurveTo(166 + i * 8, 172 - i * 6, 172 + i * 6, 158 - i * 8);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }
  ctx.restore();
}

function drawLegs(ctx, t) {
  const sway = Math.sin(t * 2.4 + 1.4) * 0.6;
  for (const side of [-1, 1]) {
    const x = 110 + side * 19;
    ctx.beginPath();
    ctx.moveTo(x - 9, 176);
    ctx.bezierCurveTo(x - 11 + sway * side, 190, x - 10, 198, x - 8, 200);
    ctx.quadraticCurveTo(x, 204, x + 8, 200);
    ctx.bezierCurveTo(x + 10, 198, x + 11 + sway * side, 190, x + 9, 176);
    ctx.closePath();
    paint(ctx, skinFill(ctx, x - 10, 176, x + 10, 202), 2.8);

    ctx.beginPath();
    ctx.ellipse(x, 199, 11, 5.4, 0, 0, Math.PI * 2);
    paint(ctx, C.skin, 2.6);
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath();
      ctx.moveTo(x + i * 5.4, 201);
      ctx.lineTo(x + i * 6.4, 206);
      ctx.strokeStyle = C.outline;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }
}

function drawArms(ctx, t, hop) {
  const sway = Math.sin(t * 2.4 + 0.4) * 1.8;
  for (const side of [-1, 1]) {
    const shoulderX = 110 + side * 32;
    const handX = 110 + side * 42;
    const handY = 160 + sway;
    ctx.beginPath();
    ctx.moveTo(shoulderX, 136 + hop);
    ctx.bezierCurveTo(shoulderX + side * 10, 144 + hop, handX + side * 2, 150 + sway, handX, handY);
    ctx.strokeStyle = skinFill(ctx, shoulderX, 136, handX, 160);
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(shoulderX, 136 + hop);
    ctx.bezierCurveTo(shoulderX + side * 10, 144 + hop, handX + side * 2, 150 + sway, handX, handY);
    ctx.strokeStyle = C.outline;
    ctx.lineWidth = 16.5;
    ctx.globalCompositeOperation = 'destination-over';
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';

    ctx.beginPath();
    ctx.ellipse(handX, handY + 3, 6.4, 6, 0, 0, Math.PI * 2);
    paint(ctx, C.skin, 2.4);
    for (let i = 0; i < 4; i += 1) {
      const fx = handX - 4.2 + i * 2.8;
      ctx.beginPath();
      ctx.moveTo(fx, handY + 7);
      ctx.lineTo(fx + (i - 1.5) * 0.8, handY + 11);
      ctx.strokeStyle = C.outline;
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }
}

function drawBody(ctx, t, breath, hop) {
  ctx.save();
  ctx.translate(110, 168 + hop);
  ctx.scale(1 - breath * 0.3, 1 + breath);
  ctx.translate(-110, -168);

  ctx.beginPath();
  ctx.moveTo(110, 128);
  ctx.bezierCurveTo(140, 128, 147, 148, 143, 168);
  ctx.bezierCurveTo(140, 184, 128, 189, 110, 189);
  ctx.bezierCurveTo(92, 189, 80, 184, 77, 168);
  ctx.bezierCurveTo(73, 148, 80, 128, 110, 128);
  ctx.closePath();
  paint(ctx, skinFill(ctx, 80, 128, 142, 188), 3);

  ctx.beginPath();
  ctx.ellipse(110, 158, 20, 22, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(54, 60, 72, 0.95)';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(110, 134, 26, 9, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(30, 34, 42, 0.55)';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(94, 146, 8, 14, -0.15, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
  ctx.fill();
  ctx.restore();
}

function drawGill(ctx, bx, by, angle, length, phase, side) {
  const wave = Math.sin(phase) * 0.1 + Math.sin(phase * 0.55) * 0.04;
  const a = angle + wave * side;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const nx = -sin;
  const ny = cos;
  const steps = 14;
  const halfWidth = (tt) => 17.5 * (1 - tt * 0.72) * (1 + 0.2 * Math.sin(tt * Math.PI * 3 + phase * 0.6));

  const outer = [];
  const inner = [];
  for (let i = 0; i <= steps; i += 1) {
    const tt = i / steps;
    const px = bx + cos * length * tt;
    const py = by + sin * length * tt;
    const w = halfWidth(tt);
    outer.push([px + nx * w, py + ny * w]);
    inner.push([px - nx * w, py - ny * w]);
  }

  ctx.beginPath();
  ctx.moveTo(outer[0][0], outer[0][1]);
  for (let i = 1; i < outer.length; i += 1) {
    const [x0, y0] = outer[i - 1];
    const [x1, y1] = outer[i];
    ctx.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 - 0.5, x1, y1);
  }
  for (let i = inner.length - 1; i >= 0; i -= 1) {
    const [x1, y1] = inner[i];
    ctx.lineTo(x1, y1);
  }
  ctx.closePath();
  const g = ctx.createLinearGradient(bx, by, bx + cos * length, by + sin * length);
  g.addColorStop(0, C.gillBase);
  g.addColorStop(0.45, C.gillTip);
  g.addColorStop(1, '#7CF3EC');
  paint(ctx, g, 2.4);

  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.quadraticCurveTo(bx + cos * length * 0.5, by + sin * length * 0.5 - 1.2, bx + cos * length * 0.94, by + sin * length * 0.94);
  ctx.strokeStyle = C.gillStalk;
  ctx.lineWidth = 3.6;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(bx + cos * length * 0.9, by + sin * length * 0.9, 2.4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.fill();
}

function drawEyes(ctx, parallax, lookX, lookY, blink) {
  for (const side of [-1, 1]) {
    const ex = side * 32 + parallax;
    ctx.save();
    ctx.translate(ex, 4);
    ctx.scale(1, 1 - blink * 0.94);

    const iris = ctx.createRadialGradient(lookX * 1.6 - 3, lookY * 1.4 - 3, 2, 0, 0, 11);
    iris.addColorStop(0, C.irisRing2);
    iris.addColorStop(0.6, C.irisRing);
    iris.addColorStop(1, '#0E7C8C');
    ctx.beginPath();
    ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
    ctx.fillStyle = iris;
    ctx.fill();
    ctx.strokeStyle = C.outline;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(lookX * 1.6, lookY * 1.4, 5.2, 0, Math.PI * 2);
    ctx.fillStyle = C.pupil;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(lookX * 1.6 - 3.4, lookY * 1.4 - 3.6, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = C.white;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lookX * 1.6 + 3.6, lookY * 1.4 + 3.8, 1.1, 0, Math.PI * 2);
    ctx.fillStyle = C.white;
    ctx.fill();

    if (blink > 0.85) {
      ctx.beginPath();
      ctx.moveTo(-9, 0);
      ctx.quadraticCurveTo(0, 4, 9, 0);
      ctx.strokeStyle = C.outline;
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawHead(ctx, t, tilt, hop, lookX, lookY, blink) {
  const cx = 110 + tilt * 2;
  const cy = 92 + hop + Math.sin(t * 2.4 + 0.7) * 1.8;
  const parallax = tilt * 1.35;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt * 0.028);

  const headGrad = ctx.createRadialGradient(-18, -20, 8, 0, 8, 70);
  headGrad.addColorStop(0, '#3A414E');
  headGrad.addColorStop(0.5, C.skin);
  headGrad.addColorStop(1, '#22262F');

  ctx.beginPath();
  ctx.ellipse(0, 0, 56, 44, 0, 0, Math.PI * 2);
  paint(ctx, headGrad, 3);

  ctx.beginPath();
  ctx.ellipse(0, 12, 48, 30, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(43, 48, 58, 0.9)';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(0, 30, 30, 12, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(30, 34, 42, 0.45)';
  ctx.fill();

  ctx.save();
  ctx.rotate((-25 * Math.PI) / 180);
  ctx.beginPath();
  ctx.ellipse(-24, -24, 20, 11, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fill();
  ctx.restore();

  drawEyes(ctx, parallax, lookX, lookY, blink);

  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(side * 6 + parallax * 0.9, 11, 1.2, 0, Math.PI * 2);
    ctx.fillStyle = C.outline;
    ctx.fill();
  }

  ctx.save();
  ctx.translate(parallax, 0);
  ctx.beginPath();
  ctx.moveTo(-18, 18);
  ctx.quadraticCurveTo(-9, 24, 0, 19);
  ctx.quadraticCurveTo(9, 24, 18, 18);
  ctx.strokeStyle = C.outline;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();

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
    S.glanceUntil = time + 1000 + Math.random() * 900;
    S.nextGlance = time + 2500 + Math.random() * 2200;
  }
  if (time > S.glanceUntil) S.autoTarget = { x: 0, y: 0 };

  if (time > S.nextMicro) {
    const kinds = ['hop', 'tilt', 'shimmer'];
    S.microKind = kinds[Math.floor(Math.random() * kinds.length)];
    S.microUntil = time + 800 + Math.random() * 500;
    S.nextMicro = time + 6000 + Math.random() * 5000;
    if (S.microKind === 'hop') S.hop.vx = 18;
    if (S.microKind === 'tilt') S.tilt.vx += 1.5;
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
  const tilt = spring(S.tilt, aim.x * 1.1 + (S.hovering ? 1 : 0) + (S.microKind === 'tilt' ? 1.3 : 0), 105, 9, dt);
  const hop = spring(S.hop, 0, 140, 8.5, dt) * -0.18;
  const breath = Math.sin(t * 2.4) * (busy ? 0.02 : 0.014);

  const size = canvas.width;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  const scale = size / VB;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  drawShadow(ctx);
  drawTail(ctx, t);
  drawLegs(ctx, t);
  ctx.save();
  ctx.translate(0, hop);
  drawBody(ctx, t, breath, hop);
  drawArms(ctx, t, hop);
  ctx.restore();

  const gillSpecs = [
    { y: 64, len: 38, angle: -Math.PI * 0.72 },
    { y: 88, len: 36, angle: Math.PI },
    { y: 110, len: 29, angle: Math.PI * 0.88 },
  ];
  for (let i = 0; i < 3; i += 1) {
    const spec = gillSpecs[i];
    drawGill(ctx, 58, spec.y + hop, spec.angle, spec.len, t * 1.8 + i * 0.9, 1);
    drawGill(ctx, 162, spec.y + hop, Math.PI - spec.angle, spec.len, t * 1.8 + i * 0.9 + 0.7, -1);
  }

  drawHead(ctx, t, tilt, hop, lookX, lookY, blink);

  if (busy) {
    for (let i = 0; i < 5; i += 1) {
      const angle = t * 1.7 + (i * Math.PI * 2) / 5;
      ctx.beginPath();
      ctx.arc(110 + Math.cos(angle) * 78, 60 + Math.sin(angle) * 34, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 232, 225, 0.8)';
      ctx.fill();
    }
  }
}
