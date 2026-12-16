// EXELYN mascot "Axo" — 2.5D vector rig, redrawn to match the reference artwork:
// big round head, six feathery cyan gills, glossy teal eyes, standing body with
// empty hands, thick finned tail. Continuous spring + sine motion, no frame swaps.

const W = 200;
const H = 200;

const C = {
  skin: '#2B303B',
  skinMid: '#252A34',
  skinDark: '#1B1F27',
  skinLight: '#39404E',
  belly: '#343B47',
  outline: '#14171D',
  gill: '#5FE3D8',
  gillDeep: '#2DD4BF',
  gillEdge: '#1F7F7A',
  eyeSocket: '#0E1418',
  iris: '#2DD4BF',
  irisDeep: '#0F5E5B',
  white: '#F5FFFD',
};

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
  nextGlance: 2800,
  glanceUntil: 0,
  nextMicro: 5200,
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
export function pulseAxo() { S.hop.vx = 26; S.tilt.vx += 2; }

function spring(part, target, stiffness, damping, dt) {
  part.vx += ((target - part.x) * stiffness - part.vx * damping) * dt;
  part.x += part.vx * dt;
  return part.x;
}

function skinGradient(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, C.skinLight);
  g.addColorStop(0.45, C.skin);
  g.addColorStop(1, C.skinDark);
  return g;
}

function fillStroke(ctx, fill, stroke = C.outline, width = 2.4) {
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function leaf(ctx, bx, by, a, len, width, fill, stroke, strokeWidth) {
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const nx = -sin;
  const ny = cos;
  const tipX = bx + cos * len;
  const tipY = by + sin * len;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.quadraticCurveTo(bx + cos * len * 0.45 + nx * width, by + sin * len * 0.45 + ny * width, tipX, tipY);
  ctx.quadraticCurveTo(bx + cos * len * 0.5 - nx * width * 0.85, by + sin * len * 0.5 - ny * width * 0.85, bx, by);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = strokeWidth;
  ctx.stroke();
}

function drawGill(ctx, bx, by, angle, length, width, phase, mirror) {
  const sway = Math.sin(phase) * 0.16 + Math.sin(phase * 0.7) * 0.06;
  const a = angle + sway * mirror;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const tipX = bx + cos * length;
  const tipY = by + sin * length;
  const g = ctx.createLinearGradient(bx, by, tipX, tipY);
  g.addColorStop(0, C.gillDeep);
  g.addColorStop(1, C.gill);

  leaf(ctx, bx, by, a, length, width * 1.25, g, C.gillEdge, 2.2);

  const lobes = [
    { at: 0.4, spread: 0.82, len: 0.44, w: 0.8 },
    { at: 0.62, spread: 0.9, len: 0.33, w: 0.68 },
  ];
  for (const lobe of lobes) {
    const px = bx + cos * length * lobe.at;
    const py = by + sin * length * lobe.at;
    const wobble = Math.sin(phase + lobe.at * 3) * 0.1;
    for (const side of [-1, 1]) {
      const la = a + side * (lobe.spread + wobble);
      leaf(ctx, px, py, la, length * lobe.len, width * lobe.w, g, C.gillEdge, 1.8);
    }
  }
}

function drawTail(ctx, t, hop) {
  const sway = Math.sin(t * 1.9) * 4;
  const sway2 = Math.sin(t * 1.9 + 0.8) * 6;
  ctx.save();
  ctx.translate(0, hop);
  ctx.beginPath();
  ctx.moveTo(122, 136);
  ctx.bezierCurveTo(162, 152 + sway, 186, 132 + sway2, 193, 98 + sway2);
  ctx.bezierCurveTo(178, 136 + sway2, 152, 158 + sway, 120, 176);
  ctx.closePath();
  fillStroke(ctx, skinGradient(ctx, 126, 142, 192, 110), C.outline, 2.6);

  ctx.beginPath();
  ctx.moveTo(176, 112 + sway2);
  ctx.quadraticCurveTo(190, 104 + sway2, 192, 98 + sway2);
  ctx.strokeStyle = 'rgba(95, 227, 216, 0.6)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke();

  for (let i = 0; i < 3; i += 1) {
    ctx.beginPath();
    ctx.moveTo(134 + i * 13, 152 + i * 2 + sway * 0.4);
    ctx.quadraticCurveTo(146 + i * 13, 144 + i * 2 + sway * 0.4, 154 + i * 13, 132 + i * 2 + sway2 * 0.3);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  ctx.restore();
}

function drawLegs(ctx, t, hop) {
  const shift = Math.sin(t * 2.4 + 1.2) * 0.8;
  for (const side of [-1, 1]) {
    const x = 100 + side * 22;
    ctx.beginPath();
    ctx.moveTo(x - 12, 152);
    ctx.quadraticCurveTo(x - 14 + shift * side, 176, x - 10, 190);
    ctx.quadraticCurveTo(x, 196, x + 10, 190);
    ctx.quadraticCurveTo(x + 14 + shift * side, 176, x + 12, 152);
    ctx.closePath();
    fillStroke(ctx, skinGradient(ctx, x - 12, 152, x + 12, 192), C.outline, 2.4);
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath();
      ctx.moveTo(x + i * 6, 188);
      ctx.lineTo(x + i * 7, 195);
      ctx.strokeStyle = C.outline;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }
  void hop;
}

function drawBody(ctx, t, breath, hop) {
  ctx.save();
  ctx.translate(100, 150 + hop);
  ctx.scale(1 - breath * 0.35, 1 + breath);
  ctx.translate(-100, -150);

  const armSway = Math.sin(t * 2.4 + 0.4) * 2.2;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(100 + side * 34, 112);
    ctx.quadraticCurveTo(100 + side * 44, 132 + armSway * 0.3, 100 + side * 40, 152 + armSway);
    ctx.strokeStyle = skinGradient(ctx, 100, 112, 100 + side * 44, 152);
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(100 + side * 40, 156 + armSway, 8, 7, 0, 0, Math.PI * 2);
    fillStroke(ctx, C.skinMid, C.outline, 2.2);
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath();
      ctx.moveTo(100 + side * 40 + i * 3.4, 160 + armSway);
      ctx.lineTo(100 + side * 40 + i * 4.2, 165 + armSway);
      ctx.strokeStyle = C.outline;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }

  ctx.beginPath();
  ctx.moveTo(100, 100);
  ctx.bezierCurveTo(138, 100, 148, 132, 142, 158);
  ctx.bezierCurveTo(136, 182, 64, 182, 58, 158);
  ctx.bezierCurveTo(52, 132, 62, 100, 100, 100);
  ctx.closePath();
  fillStroke(ctx, skinGradient(ctx, 58, 100, 142, 182), C.outline, 2.6);

  ctx.beginPath();
  ctx.ellipse(100, 146, 30, 26, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(52, 59, 71, 0.55)';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(76, 122, 12, 20, -0.2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.fill();
  ctx.restore();
}

function drawHead(ctx, t, tilt, hop, lookX, lookY, blink, state) {
  const cx = 100 + tilt * 2.4;
  const cy = 70 + hop + Math.sin(t * 2.4 + 0.7) * 2;
  const parallax = tilt * 0.8;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt * 0.035);

  const headGrad = ctx.createRadialGradient(-16, -18, 6, 0, 6, 62);
  headGrad.addColorStop(0, '#3D4553');
  headGrad.addColorStop(0.5, C.skin);
  headGrad.addColorStop(1, C.skinDark);

  ctx.beginPath();
  ctx.ellipse(0, 0, 54, 44, 0, 0, Math.PI * 2);
  fillStroke(ctx, headGrad, C.outline, 2.8);

  ctx.beginPath();
  ctx.ellipse(0, 16, 38, 26, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(52, 59, 71, 0.35)';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(-20, -22, 18, 11, -0.55, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fill();

  const gillSpec = [
    { y: -16, angle: -1.15, len: 46, w: 13 },
    { y: 0, angle: -0.55, len: 52, w: 14 },
    { y: 16, angle: -0.05, len: 44, w: 12 },
  ];
  for (let i = 0; i < 3; i += 1) {
    const phase = t * 1.8 + i * 0.85;
    const gs = gillSpec[i];
    drawGill(ctx, -44, gs.y, Math.PI - gs.angle, gs.len, gs.w, phase, 1);
    drawGill(ctx, 44, gs.y, gs.angle, gs.len, gs.w, phase + 0.7, -1);
  }

  const happy = state === 'done';
  for (const side of [-1, 1]) {
    const ex = side * 22 + parallax;
    ctx.save();
    ctx.translate(ex, -2);
    ctx.scale(1, 1 - blink * 0.94);
    if (happy) {
      ctx.strokeStyle = C.gill;
      ctx.lineWidth = 4.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-10, 3);
      ctx.quadraticCurveTo(0, -9, 10, 3);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.ellipse(0, 0, 15, 16, 0, 0, Math.PI * 2);
      fillStroke(ctx, C.eyeSocket, C.outline, 2.4);
      const iris = ctx.createRadialGradient(lookX * 2.6, lookY * 2.2, 2, 0, 0, 15);
      iris.addColorStop(0, C.iris);
      iris.addColorStop(0.55, C.irisDeep);
      iris.addColorStop(1, '#08211F');
      ctx.beginPath();
      ctx.ellipse(lookX * 3, lookY * 2.6, 10.5, 11.5, 0, 0, Math.PI * 2);
      fillStroke(ctx, iris, null);
      ctx.beginPath();
      ctx.ellipse(lookX * 3, lookY * 2.6 + 1, 5.4, 6.4, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#06181A';
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(lookX * 3 - 4.2, lookY * 2.6 - 5, 4.4, 4.4, 0, 0, Math.PI * 2);
      ctx.fillStyle = C.white;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(lookX * 3 + 4.4, lookY * 2.6 + 5, 1.9, 1.9, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(245, 255, 253, 0.75)';
      ctx.fill();
    }
    ctx.restore();
  }

  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * 7, 20, 2.1, 1.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20, 23, 29, 0.75)';
    ctx.fill();
  }

  ctx.beginPath();
  ctx.moveTo(-13, 27);
  ctx.quadraticCurveTo(0, 38, 13, 27);
  ctx.strokeStyle = C.outline;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-5, 31.6);
  ctx.quadraticCurveTo(0, 33.6, 5, 31.6);
  ctx.strokeStyle = 'rgba(95, 227, 216, 0.35)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * 33, 12, 9, 5.2, side * 0.25, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(95, 227, 216, 0.14)';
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
    S.glanceUntil = time + 1000 + Math.random() * 1000;
    S.nextGlance = time + 2400 + Math.random() * 2200;
  }
  if (time > S.glanceUntil) S.autoTarget = { x: 0, y: 0 };

  if (time > S.nextMicro) {
    const kinds = ['hop', 'tilt', 'shimmer'];
    S.microKind = kinds[Math.floor(Math.random() * kinds.length)];
    S.microUntil = time + 800 + Math.random() * 500;
    S.nextMicro = time + 5000 + Math.random() * 5000;
    if (S.microKind === 'hop') S.hop.vx = 18;
    if (S.microKind === 'tilt') S.tilt.vx += 1.6;
  }
  if (time > S.microUntil) S.microKind = '';

  if (time > S.nextBlink) {
    S.blinkStart = time;
    S.nextBlink = time + 2500 + Math.random() * 3000;
    S.doubleBlink = Math.random() > 0.68;
  }
  let blink = 0;
  const elapsed = time - S.blinkStart;
  if (S.blinkStart > 0 && elapsed < 150) blink = elapsed < 70 ? 0.5 : 1;
  else if (S.doubleBlink && elapsed > 200 && elapsed < 340) blink = 0.85;
  else if (S.doubleBlink && elapsed > 340) S.doubleBlink = false;

  const manual = time < S.manualUntil;
  const aim = S.typing ? { x: 0, y: 1 } : manual ? S.gaze : S.autoTarget;
  const lookX = clamp(spring(S.look, aim.x * 1.8, 160, 13, dt), -1.8, 1.8);
  const lookY = clamp(spring(S.look, aim.y * 1.2, 160, 13, dt), -1.2, 1.2);
  const tilt = spring(S.tilt, aim.x * 1.1 + (S.hovering ? 1 : 0) + (S.microKind === 'tilt' ? 1.3 : 0), 110, 9, dt);
  const hop = spring(S.hop, 0, 140, 8.5, dt) * -0.2;
  const breath = Math.sin(t * 2.4) * (busy ? 0.03 : 0.022);
  const sway = Math.sin(t * 1.1) * 1.2;

  const size = canvas.width;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  const scale = size / W;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.lineJoin = 'round';

  const bodyY = Math.sin(t * 2.4) * 2;
  ctx.save();
  ctx.translate(100, 100);
  ctx.rotate((sway * Math.PI) / 180);
  ctx.translate(-100, -100);

  drawTail(ctx, t, hop + bodyY * 0.3);
  drawLegs(ctx, t, hop);
  drawBody(ctx, t, breath, hop + bodyY * 0.5);
  drawHead(ctx, t, tilt, hop + bodyY * 0.8, lookX, lookY, blink, state);
  ctx.restore();

  if (busy) {
    for (let i = 0; i < 5; i += 1) {
      const angle = t * 1.7 + (i * Math.PI * 2) / 5;
      ctx.beginPath();
      ctx.arc(100 + Math.cos(angle) * 74, 52 + Math.sin(angle) * 30, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(95, 227, 216, 0.8)';
      ctx.fill();
    }
  }
  void H;
}
