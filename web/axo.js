// EXELYN mascot "Axo" — 100% procedural pixel creature (no image files, no props).
// Everything below is drawn on a 64x64 pixel grid with articulated, spring-driven parts.

const GRID = 64;
const COLORS = {
  body: [48, 54, 64],
  bodyDark: [36, 41, 49],
  bodyLight: [64, 72, 84],
  belly: [56, 63, 74],
  ink: [16, 18, 22],
  pupil: [236, 255, 249],
  glint: [255, 255, 255],
  frill: [16, 185, 129],
  frillLight: [110, 231, 183],
  spark: [250, 250, 250],
  mouth: [22, 25, 30],
};

let canvasOff = null;
let offCtx = null;
let frame = null;
let pixels = null;

const gaze = { x: 0, y: 0 };
const gazeTarget = { x: 0, y: 0 };
let typing = false;
let hovering = false;

const springs = {
  pupilX: { value: 0, velocity: 0, target: 0 },
  pupilY: { value: 0, velocity: 0, target: 0 },
  headTilt: { value: 0, velocity: 0, target: 0 },
  hop: { value: 0, velocity: 0, target: 0 },
};

let blink = { next: 0, until: 0, step: 0, double: false };
let lastTime = 0;

export function setAxoGaze(x, y) {
  gazeTarget.x = Math.max(-1, Math.min(1, x));
  gazeTarget.y = Math.max(-1, Math.min(1, y));
  gaze.x = gazeTarget.x;
  gaze.y = gazeTarget.y;
}

export function setAxoTyping(value) {
  typing = Boolean(value);
}

export function setAxoHover(value) {
  hovering = Boolean(value);
}

export function pulseAxo() {
  springs.hop.velocity = 46;
  springs.headTilt.velocity += 5;
}

function init() {
  canvasOff = document.createElement('canvas');
  canvasOff.width = GRID;
  canvasOff.height = GRID;
  offCtx = canvasOff.getContext('2d');
  frame = offCtx.createImageData(GRID, GRID);
  pixels = frame.data;
}

function clear() {
  pixels.fill(0);
}

function put(x, y, color, alpha = 255) {
  if (x < 0 || y < 0 || x >= GRID || y >= GRID) return;
  const offset = ((y | 0) * GRID + (x | 0)) * 4;
  pixels[offset] = color[0];
  pixels[offset + 1] = color[1];
  pixels[offset + 2] = color[2];
  pixels[offset + 3] = alpha;
}

function mix(a, b, amount) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * amount),
    Math.round(a[1] + (b[1] - a[1]) * amount),
    Math.round(a[2] + (b[2] - a[2]) * amount),
  ];
}

function ellipse(cx, cy, rx, ry, color, shade) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y += 1) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x += 1) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy > 1) continue;
      const light = Math.max(0, Math.min(1, 0.5 - dy * 0.5 - dx * 0.25));
      put(x, y, shade ? mix(color, shade, light * 0.55) : color);
    }
  }
}

function stroke(x0, y0, x1, y1, thickness, color) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) || 1;
  const half = (thickness - 1) / 2;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    for (let oy = -Math.ceil(half); oy <= Math.ceil(half); oy += 1) {
      for (let ox = -Math.ceil(half); ox <= Math.ceil(half); ox += 1) put(Math.round(x + ox), Math.round(y + oy), color);
    }
  }
}

function frill(bx, by, angle, length, thickness, color, tipColor) {
  const segments = 5;
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const bend = Math.sin(t * Math.PI * 0.9) * 2.2;
    const x = bx + Math.cos(angle) * length * t;
    const y = by + Math.sin(angle) * length * t - bend;
    const size = Math.max(1, Math.round(thickness * (1 - t * 0.55)));
    for (let oy = 0; oy < size; oy += 1) {
      for (let ox = 0; ox < size; ox += 1) {
        put(Math.round(x + ox), Math.round(y + oy), t > 0.55 ? tipColor : color);
      }
    }
  }
}

function springStep(spring, target, stiffness, damping, dt) {
  spring.target = target;
  const force = (spring.target - spring.value) * stiffness;
  spring.velocity = (spring.velocity + force * dt) * Math.exp(-damping * dt);
  spring.value += spring.velocity * dt;
  return spring.value;
}

function drawEye(cx, cy, lookX, lookY, lid, happy) {
  const socketW = 5;
  const socketH = 5;
  for (let y = 0; y < socketH; y += 1) {
    for (let x = 0; x < socketW; x += 1) {
      const edgeX = x === 0 || x === socketW - 1;
      const edgeY = y === 0 || y === socketH - 1;
      if (edgeX && edgeY) continue;
      put(cx - 2 + x, cy - 2 + y, COLORS.ink);
    }
  }
  if (happy) {
    put(cx - 2, cy + 1, COLORS.pupil);
    put(cx - 1, cy, COLORS.pupil);
    put(cx, cy - 1, COLORS.pupil);
    put(cx + 1, cy, COLORS.pupil);
    put(cx + 2, cy + 1, COLORS.pupil);
    return;
  }
  const px = cx - 1 + Math.round(lookX);
  const py = cy - 1 + Math.round(lookY);
  for (let y = 0; y < 3; y += 1) for (let x = 0; x < 3; x += 1) put(px + x, py + y, COLORS.frillLight);
  put(px + 1, py + 1, COLORS.ink);
  put(px, py, COLORS.glint);
  for (let i = 0; i < lid; i += 1) {
    for (let x = 0; x < socketW; x += 1) put(cx - 2 + x, cy - 2 + i, COLORS.body);
  }
  if (lid >= 3) {
    for (let x = 0; x < socketW; x += 1) put(cx - 2 + x, cy - 2 + 3, COLORS.bodyDark);
  }
}

function drawBody(t, breath, hop) {
  const bob = Math.sin(t * 1.6) * 0.6 - hop;
  const chest = 1 + breath;
  const bodyY = 45 + bob;
  const bodyRx = 11.5 * chest;
  const bodyRy = 10 * chest;
  ellipse(32, bodyY, bodyRx, bodyRy, COLORS.body, COLORS.bodyLight);
  ellipse(32, bodyY + 2.5, bodyRx * 0.62, bodyRy * 0.55, COLORS.belly, COLORS.bodyLight);

  stroke(24, 51 + bob, 21, 58 + bob, 3, COLORS.bodyDark);
  stroke(40, 51 + bob, 43, 58 + bob, 3, COLORS.bodyDark);
  ellipse(19.5, 58.5 + bob, 4, 2.6, COLORS.body, COLORS.bodyLight);
  ellipse(44.5, 58.5 + bob, 4, 2.6, COLORS.body, COLORS.bodyLight);

  const armSwing = Math.sin(t * 1.6 + 0.6) * (1 + breath * 2);
  stroke(23, 40 + bob, 18 + armSwing * 0.3, 48 + bob, 3, COLORS.body, COLORS.bodyLight);
  stroke(41, 40 + bob, 46 - armSwing * 0.3, 48 + bob, 3, COLORS.body, COLORS.bodyLight);
  ellipse(17 + armSwing * 0.3, 49.5 + bob, 2.8, 2.4, COLORS.body, COLORS.bodyLight);
  ellipse(47 - armSwing * 0.3, 49.5 + bob, 2.8, 2.4, COLORS.body, COLORS.bodyLight);
}

function drawTail(t, bob) {
  const baseY = 47 + bob;
  for (let i = 0; i <= 8; i += 1) {
    const p = i / 8;
    const x = 40 + p * 15;
    const y = baseY + p * 5 + Math.sin(t * 2.1 - p * 2.4) * (1.2 + p * 2.2);
    const size = Math.max(1, Math.round(4 - p * 2));
    for (let oy = 0; oy < size; oy += 1) for (let ox = 0; ox < size; ox += 1) put(Math.round(x + ox), Math.round(y + oy), COLORS.bodyDark);
    if (i > 2 && i % 2 === 0) put(Math.round(x + 1), Math.round(y - 1), COLORS.bodyLight);
  }
}

function drawHead(t, tilt, bob) {
  const cx = 32 + tilt * 1.6;
  const cy = 26 + bob + Math.abs(tilt) * 0.4;
  ellipse(cx, cy + 1.5, 14.5, 12.5, COLORS.body, COLORS.bodyLight);
  ellipse(cx, cy + 4.5, 10.5, 7, COLORS.belly, COLORS.bodyLight);
  ellipse(cx, cy - 5.5, 9, 6, COLORS.bodyLight, COLORS.body);

  for (let i = 0; i < 3; i += 1) {
    const phase = t * 1.7 + i * 0.85;
    const angle = Math.PI + 0.5 - i * 0.42 + Math.sin(phase) * 0.16;
    frill(cx - 12, cy - 4 + i * 3.4, angle, 11.5 + Math.sin(phase) * 1.1, 3.2, COLORS.frill, COLORS.frillLight);
    const angleR = -0.5 + i * 0.42 + Math.sin(phase + 0.7) * 0.16;
    frill(cx + 12, cy - 4 + i * 3.4, angleR, 11.5 + Math.sin(phase + 0.7) * 1.1, 3.2, COLORS.frill, COLORS.frillLight);
  }

  const lid = blink.step;
  const happy = blink.happy;
  drawEye(cx - 6, cy - 0.5, springs.pupilX.value, springs.pupilY.value, lid, happy);
  drawEye(cx + 6, cy - 0.5, springs.pupilX.value, springs.pupilY.value, lid, happy);

  put(cx - 2, cy + 4, COLORS.mouth);
  put(cx - 1, cy + 5, COLORS.mouth);
  put(cx, cy + 5, COLORS.mouth);
  put(cx + 1, cy + 5, COLORS.mouth);
  put(cx + 2, cy + 4, COLORS.mouth);
  put(cx - 9, cy + 2, mix(COLORS.body, COLORS.frill, 0.35));
  put(cx + 9, cy + 2, mix(COLORS.body, COLORS.frill, 0.35));
  put(cx - 4, cy - 7, COLORS.bodyLight);
  put(cx - 3, cy - 8, COLORS.bodyLight);
}

function drawSparks(t, state, bob) {
  const busy = state === 'thinking' || state === 'working';
  if (!busy) return;
  const count = state === 'thinking' ? 4 : 6;
  for (let i = 0; i < count; i += 1) {
    const angle = t * (state === 'thinking' ? 1.5 : 2.4) + (i * Math.PI * 2) / count;
    const radius = state === 'thinking' ? 13 : 11 + (i % 2) * 3;
    const x = 32 + Math.cos(angle) * radius;
    const y = 30 + Math.sin(angle) * radius * 0.55 + bob;
    put(x, y, i % 2 ? COLORS.frillLight : COLORS.spark);
    if (state === 'working' && i % 3 === 0) put(x, y - 1, COLORS.spark);
  }
}

function blit(target) {
  offCtx.putImageData(frame, 0, 0);
  const ctx = target.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, target.width, target.height);
  const scale = Math.max(1, Math.floor(target.width / GRID));
  if (target.width >= GRID) {
    const size = GRID * scale;
    ctx.drawImage(canvasOff, (target.width - size) / 2, (target.height - size) / 2, size, size);
  } else {
    ctx.drawImage(canvasOff, 0, 0, target.width, target.height);
  }
}

export function drawAxo(target, state = 'idle', time = 0) {
  if (!canvasOff) init();
  const dt = Math.min(0.05, Math.max(0.008, (time - lastTime) / 1000 || 0.016));
  lastTime = time;
  const t = time / 1000;

  if (time > blink.next) {
    blink.until = time + 140;
    blink.next = time + 2200 + Math.random() * 4300;
    blink.double = Math.random() > 0.72;
  }
  if (time < blink.until) {
    const progress = 1 - (blink.until - time) / 140;
    blink.step = progress < 0.34 ? 1 : progress < 0.67 ? 2 : 3;
  } else if (blink.double && time > blink.until + 90 && time < blink.until + 230) {
    blink.step = 2;
  } else {
    blink.step = 0;
  }
  blink.happy = state === 'done';

  const focus = typing ? 0.55 : 1;
  springStep(springs.pupilX, gazeTarget.x * 1.9 * focus, 190, 16, dt);
  springStep(springs.pupilY, (typing ? 1 : gazeTarget.y) * 1.3, 190, 16, dt);
  const tiltTarget = gazeTarget.x * 0.5 + (hovering ? 0.35 : 0) + (state === 'thinking' ? -0.2 : 0);
  const tilt = springStep(springs.headTilt, tiltTarget, 120, 12, dt);
  const hop = springStep(springs.hop, 0, 140, 9, dt) * 0.08;
  const breath = Math.sin(t * 1.6) * 0.03;

  clear();
  const bob = Math.sin(t * 1.6) * 0.5;
  drawTail(t, bob);
  drawBody(t, breath, hop);
  drawHead(t, tilt, bob - hop);
  drawSparks(t, state, bob);
  if (state === 'done') {
    for (let i = 0; i < 3; i += 1) {
      const angle = t * 3 + i * 2.1;
      put(32 + Math.cos(angle) * 16, 22 + Math.sin(angle) * 8, COLORS.spark);
    }
  }
  blit(target);
}
