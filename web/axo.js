// EXELYN mascot — floating 3D head-only boxy cyber-axolotl (Groq-bot style).
// Three.js chassis + emissive visor canvas texture + six feathered cyber-gills.
import * as THREE from '/vendor/three.module.js';

const SIZE = 320;
const CYAN = '#38E8E1';
const BLUE = '#38BDF8';
const SCALE_VEC = new THREE.Vector3(1, 1, 1);
const LIGHT_GPU = window.matchMedia('(max-width: 720px), (prefers-reduced-motion: reduce)').matches;

const S = {
  gaze: { x: 0, y: 0 },
  manualUntil: 0,
  auto: { yaw: 0, pitch: 0, roll: 0, until: 0, next: 2200 },
  yaw: { x: 0, vx: 0 },
  pitch: { x: 0, vx: 0 },
  roll: { x: 0, vx: 0 },
  hop: { x: 0, vx: 0 },
  blinkStart: -1,
  nextBlink: 2200,
  doubleBlink: false,
  typing: false,
  hovering: false,
  happyUntil: 0,
  last: 0,
  lastFace: 0,
};

let renderer = null;
let scene = null;
let camera = null;
let head = null;
let gills = [];
let visorCanvas = null;
let visorCtx = null;
let visorTexture = null;
let failed = false;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const spring = (part, target, stiffness, damping, dt) => {
  part.vx += ((target - part.x) * stiffness - part.vx * damping) * dt;
  part.x += part.vx * dt;
  return part.x;
};

export function axoFailed() {
  return failed;
}

export function setAxoGaze(x, y) {
  S.gaze.x = clamp(x, -1, 1);
  S.gaze.y = clamp(y, -1, 1);
  S.manualUntil = performance.now() + 2600;
}

export function setAxoTyping(value) { S.typing = Boolean(value); }
export function setAxoHover(value) { S.hovering = Boolean(value); }
export function pulseAxo() {
  S.hop.vx = 22;
  S.happyUntil = performance.now() + 1600;
}

function roundedBox(w, h, d, radius, segments) {
  const r = Math.min(radius, Math.min(w, h, d) / 2 - 0.005);
  const geo = new THREE.BoxGeometry(w, h, d, segments, segments, segments);
  const pos = geo.attributes.position;
  const inner = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r);
  const v = new THREE.Vector3();
  const clamped = new THREE.Vector3();
  const negInner = inner.clone().negate();
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    clamped.copy(v).clamp(negInner, inner);
    const dir = v.clone().sub(clamped);
    if (dir.lengthSq() > 0) dir.setLength(r);
    v.copy(clamped).add(dir);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function environmentTexture(rendererRef) {
  const w = 64;
  const h = 32;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const t = y / (h - 1);
    const top = [12, 18, 28];
    const bottom = [30, 52, 68];
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      data[i] = top[0] + (bottom[0] - top[0]) * t;
      data[i + 1] = top[1] + (bottom[1] - top[1]) * t;
      data[i + 2] = top[2] + (bottom[2] - top[2]) * t;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(rendererRef);
  const env = pmrem.fromEquirectangular(tex).texture;
  pmrem.dispose();
  tex.dispose();
  return env;
}

function featherBlade(length, width, color) {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(width * 0.9, length * 0.35, 0, length);
  shape.quadraticCurveTo(-width * 0.9, length * 0.35, 0, 0);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: false, curveSegments: 8 });
  const mat = new THREE.MeshStandardMaterial({
    color: '#2AA9B8',
    emissive: new THREE.Color(color),
    emissiveIntensity: 1.55,
    roughness: 0.3,
    metalness: 0.05,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
  });
  return new THREE.Mesh(geo, mat);
}

let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(90, 240, 240, 0.9)');
  grad.addColorStop(0.45, 'rgba(56, 189, 248, 0.35)');
  grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

function buildGill(side, index, y) {
  const group = new THREE.Group();
  group.position.set(side * 0.88, y, 0.05);

  const socketMat = new THREE.MeshStandardMaterial({ color: '#2A303C', roughness: 0.3, metalness: 0.85 });
  const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.14, 16), socketMat);
  socket.rotation.z = Math.PI / 2;
  group.add(socket);

  const spineGroup = new THREE.Group();
  spineGroup.position.x = side * 0.07;
  group.add(spineGroup);

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(side * 0.22, 0.1 + (1 - index) * 0.06, 0.02),
    new THREE.Vector3(side * 0.44, 0.16 + (1 - index) * 0.12, 0.04),
  ]);
  const spine = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 16, 0.045, 8, false),
    new THREE.MeshStandardMaterial({ color: '#181D26', roughness: 0.45, metalness: 0.5 }),
  );
  spineGroup.add(spine);

  const blades = 7;
  for (let i = 0; i < blades; i += 1) {
    const t = 0.18 + (i / (blades - 1)) * 0.78;
    const p = curve.getPoint(t);
    const blade = featherBlade(0.34 + (1 - t) * 0.2, 0.085, '#38E8E1');
    blade.position.copy(p);
    blade.rotation.z = side > 0 ? -0.7 + i * 0.24 : Math.PI + 0.7 - i * 0.24;
    blade.rotation.y = side * 0.15;
    spineGroup.add(blade);

    const mirror = featherBlade(0.28 + (1 - t) * 0.14, 0.07, '#0EA5E9');
    mirror.position.copy(p);
    mirror.rotation.z = side > 0 ? -0.25 + i * 0.22 : Math.PI + 0.25 - i * 0.22;
    mirror.position.z -= 0.02;
    spineGroup.add(mirror);
  }

  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    color: new THREE.Color('#22D3EE'),
    map: glowTexture(),
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  glow.scale.set(1.15, 1.15, 1);
  glow.position.set(side * 0.26, 0.05, 0.02);
  group.add(glow);

  gills.push({ group: spineGroup, base: spineGroup.rotation.z, index: index + (side > 0 ? 3 : 0), side });
  return group;
}

function buildHead() {
  head = new THREE.Group();

  const shell = new THREE.Mesh(
    roundedBox(1.75, 1.55, 1.55, 0.28, 6),
    new THREE.MeshStandardMaterial({ color: '#2A3140', roughness: 0.42, metalness: 0.45 }),
  );
  head.add(shell);

  const panelMat = new THREE.MeshStandardMaterial({ color: '#242A36', roughness: 0.42, metalness: 0.5 });
  const topPanel = new THREE.Mesh(roundedBox(0.9, 0.06, 0.62, 0.02, 3), panelMat);
  topPanel.position.set(0, 0.78, -0.1);
  head.add(topPanel);

  for (let i = 0; i < 3; i += 1) {
    const vent = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.035, 0.02),
      new THREE.MeshStandardMaterial({ color: '#11151C', roughness: 0.7, metalness: 0.3 }),
    );
    vent.position.set(-0.52 + i * 0.13, -0.52, 0.78);
    head.add(vent);
  }

  const led = new THREE.Mesh(
    new THREE.SphereGeometry(0.035, 12, 12),
    new THREE.MeshStandardMaterial({ color: '#38E8E1', emissive: new THREE.Color('#38E8E1'), emissiveIntensity: 2.2 }),
  );
  led.position.set(0.66, 0.5, 0.7);
  head.add(led);

  const bezel = new THREE.Mesh(
    roundedBox(1.5, 1.32, 0.16, 0.07, 4),
    new THREE.MeshStandardMaterial({ color: '#141820', roughness: 0.32, metalness: 0.7 }),
  );
  bezel.position.set(0, 0, 0.72);
  head.add(bezel);

  visorCanvas = document.createElement('canvas');
  visorCanvas.width = 512;
  visorCanvas.height = 512;
  visorCtx = visorCanvas.getContext('2d');
  visorTexture = new THREE.CanvasTexture(visorCanvas);
  visorTexture.colorSpace = THREE.SRGBColorSpace;
  visorTexture.anisotropy = 4;

  const screen = new THREE.Mesh(
    roundedBox(1.3, 1.12, 0.08, 0.035, 4),
    new THREE.MeshStandardMaterial({
      color: '#070A10',
      roughness: 0.08,
      metalness: 0.1,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: visorTexture,
      emissiveIntensity: 1.15,
      map: visorTexture,
    }),
  );
  screen.position.set(0, 0, 0.78);
  head.add(screen);

  head.add(buildGill(-1, 0, 0.36));
  head.add(buildGill(-1, 1, 0));
  head.add(buildGill(-1, 2, -0.36));
  head.add(buildGill(1, 0, 0.36));
  head.add(buildGill(1, 1, 0));
  head.add(buildGill(1, 2, -0.36));

  return head;
}

function init(canvas) {
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: !LIGHT_GPU });
  } catch (err) {
    failed = true;
    return;
  }
  renderer.setPixelRatio(LIGHT_GPU ? 1 : Math.min(1.5, window.devicePixelRatio || 1));
  renderer.setSize(SIZE, SIZE, false);
  renderer.setClearAlpha(0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  scene = new THREE.Scene();
  scene.environment = environmentTexture(renderer);

  camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
  camera.position.set(0, 0.12, 6.6);
  camera.lookAt(0, 0, 0);

  scene.add(new THREE.AmbientLight('#22304A', 2.1));
  const key = new THREE.DirectionalLight('#E0F2FE', 3.4);
  key.position.set(-2.4, 3, 2.6);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#38BDF8', 3.0);
  rim.position.set(2.4, 0.8, -3);
  scene.add(rim);
  const fill = new THREE.DirectionalLight('#7DD3FC', 0.8);
  fill.position.set(0, -2, 2);
  scene.add(fill);

  head = buildHead();
  scene.add(head);
}

function visorFace(state, t, blink, lookX, lookY) {
  const ctx = visorCtx;
  ctx.clearRect(0, 0, 512, 512);
  const bg = ctx.createRadialGradient(256, 210, 40, 256, 256, 340);
  bg.addColorStop(0, '#0C1219');
  bg.addColorStop(1, '#070A10');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 512);

  ctx.save();
  ctx.translate(256, 256);
  ctx.shadowColor = CYAN;
  ctx.shadowBlur = 26;
  ctx.strokeStyle = CYAN;
  ctx.fillStyle = CYAN;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const happy = state === 'done' || t < S.happyUntil / 1000;
  const thinking = state === 'thinking';
  const building = state === 'working';
  const attentive = state === 'listening' || S.typing;
  const eyeR = attentive ? 74 : 68;
  const eyeX = 96;

  const eye = (side) => {
    const cx = side * eyeX + lookX * 10;
    const cy = -18 + lookY * 8;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, 1 - blink * 0.92);
    if (happy) {
      ctx.beginPath();
      ctx.moveTo(-52, 12);
      ctx.quadraticCurveTo(0, -46, 52, 12);
      ctx.lineWidth = 15;
      ctx.stroke();
    } else if (thinking) {
      ctx.beginPath();
      ctx.arc(0, 8, 52, Math.PI * 1.12, Math.PI * 1.88);
      ctx.lineWidth = 14;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(lookX * 16, 18, 13, 0, Math.PI * 2);
      ctx.fill();
    } else if (building) {
      ctx.lineWidth = 13;
      for (let i = 0; i < 4; i += 1) {
        const a = (i * Math.PI) / 2 + t * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 30, Math.sin(a) * 30);
        ctx.lineTo(Math.cos(a) * 56, Math.sin(a) * 56);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.ellipse(0, 0, eyeR * 0.72, eyeR, 0, 0, Math.PI * 2);
      ctx.lineWidth = 14;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(lookX * 12 - 6, lookY * 10 - 8, 15, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.fillStyle = CYAN;
    }
    ctx.restore();
  };
  eye(-1);
  eye(1);

  ctx.shadowBlur = 22;
  ctx.lineWidth = 13;
  const my = 96 + lookY * 6;
  if (attentive && !happy) {
    ctx.beginPath();
    ctx.ellipse(lookX * 8, my, 22, 26, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (building) {
    ctx.beginPath();
    ctx.moveTo(-52, my);
    ctx.quadraticCurveTo(-24, my + 34, 0, my);
    ctx.quadraticCurveTo(24, my + 34, 52, my);
    ctx.stroke();
  } else if (happy) {
    ctx.beginPath();
    ctx.arc(lookX * 8, my - 8, 34, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(-46, my);
    ctx.quadraticCurveTo(-23, my + 30, 0, my);
    ctx.quadraticCurveTo(23, my + 30, 46, my);
    ctx.stroke();
  }

  if (thinking) {
    const dots = Math.floor(t * 4) % 4;
    for (let i = 0; i < 4; i += 1) {
      ctx.beginPath();
      ctx.arc(-30 + i * 20, 170, 6, 0, Math.PI * 2);
      ctx.globalAlpha = i === dots ? 1 : 0.25;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  visorTexture.needsUpdate = true;
}

export function drawAxo(canvas, state = 'idle', time = 0) {
  if (failed) return;
  if (!renderer) init(canvas);
  if (!renderer) return;

  const dt = clamp((time - S.last) / 1000, 0.008, 0.05) || 0.016;
  S.last = time;
  const t = time / 1000;
  const busy = state === 'thinking' || state === 'working';

  if (time > S.auto.next) {
    const pick = [
      { yaw: 0, pitch: 0, roll: 0 },
      { yaw: -0.34, pitch: 0.06, roll: -0.1 },
      { yaw: 0.34, pitch: 0.05, roll: 0.1 },
      { yaw: 0.06, pitch: -0.16, roll: 0.03 },
    ];
    S.auto = { ...pick[Math.floor(Math.random() * pick.length)], until: time + 1200 + Math.random() * 900, next: time + 2800 + Math.random() * 2600 };
  }
  if (time > S.auto.until) S.auto = { yaw: 0, pitch: 0, roll: 0, until: 0, next: S.auto.next };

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
  const typingPitch = S.typing ? 0.22 : 0;
  const targetYaw = manual ? S.gaze.x * 0.42 : S.auto.yaw;
  const targetPitch = (manual ? S.gaze.y * 0.28 : S.auto.pitch) + typingPitch;
  const targetRoll = manual ? S.gaze.x * 0.1 : S.auto.roll;

  const yaw = spring(S.yaw, targetYaw, 90, 11, dt);
  const pitch = spring(S.pitch, targetPitch, 90, 11, dt);
  const roll = spring(S.roll, targetRoll, 90, 11, dt);
  const hop = spring(S.hop, 0, 150, 9, dt);

  head.rotation.y = yaw;
  head.rotation.x = pitch;
  head.rotation.z = roll;
  head.position.y = Math.sin(t * 2.2) * 0.06 + hop * -0.004;
  const scale = S.hovering ? 1.05 : 1;
  SCALE_VEC.set(scale, scale, scale);
  head.scale.lerp(SCALE_VEC, 0.12);

  const speed = busy ? 4.4 : 3.0;
  for (const g of gills) {
    g.group.rotation.z = g.base + Math.sin(t * speed + g.index * 0.7) * (busy ? 0.2 : 0.12);
    g.group.rotation.x = Math.sin(t * speed * 0.8 + g.index * 0.5) * 0.12;
  }

  // The visor is a 512x512 canvas texture; repainting and re-uploading it every
  // frame dominated GPU time, so keep the face at ~15 fps while the body moves.
  if (time - S.lastFace >= 66) {
    S.lastFace = time;
    visorFace(state, t, blink, manual ? S.gaze.x : yaw / 0.42, manual ? S.gaze.y : pitch);
  }
  renderer.render(scene, camera);
}
