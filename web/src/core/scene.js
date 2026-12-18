import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { modelUrl } from './api.js';

function metal(color, roughness = 0.32, metalness = 0.55) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function part(group, name, mesh) {
  mesh.userData.part = name;
  group.add(mesh);
  return mesh;
}

function cylinder(radius, height, material, radial = 48) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, radial), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function buildAssembly() {
  const root = new THREE.Group();
  const white = metal(0xe7ebf1, 0.24, 0.6);
  const titanium = metal(0xb8c0cb, 0.3, 0.65);
  const graphite = metal(0x343b45, 0.42, 0.35);
  const dark = metal(0x11151b, 0.55, 0.25);
  const accent = metal(0x8e99a8, 0.28, 0.7);

  const base = cylinder(1.25, 0.28, graphite, 64);
  base.position.y = -1.55;
  part(root, 'Base Mount', base);
  const baseRing = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.07, 20, 72), white);
  baseRing.rotation.x = Math.PI / 2;
  baseRing.position.y = -1.38;
  part(root, 'Base Mount', baseRing);

  const column = cylinder(0.52, 1.5, white, 48);
  column.position.y = -0.62;
  part(root, 'Main Column', column);
  const collar = cylinder(0.68, 0.18, titanium, 48);
  collar.position.y = 0.12;
  part(root, 'Main Column', collar);

  const shoulder = new THREE.Group();
  shoulder.position.set(0, 0.32, 0);
  shoulder.rotation.z = -0.18;
  root.add(shoulder);
  const joint = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.16, 24, 64), white);
  joint.rotation.y = Math.PI / 2;
  part(shoulder, 'Shoulder Joint', joint);
  const axle = cylinder(0.22, 1.15, accent, 32);
  axle.rotation.z = Math.PI / 2;
  part(shoulder, 'Shoulder Joint', axle);

  const upper = cylinder(0.38, 1.8, titanium, 40);
  upper.position.set(0.9, 0.32, 0);
  upper.rotation.z = Math.PI / 2 - 0.28;
  part(shoulder, 'Upper Arm', upper);
  const upperCap = cylinder(0.46, 0.22, white, 40);
  upperCap.position.set(1.78, 0.55, 0);
  upperCap.rotation.z = Math.PI / 2 - 0.28;
  part(shoulder, 'Upper Arm', upperCap);

  const elbow = new THREE.Group();
  elbow.position.set(1.86, 0.62, 0);
  shoulder.add(elbow);
  const elbowRing = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.12, 20, 56), white);
  elbowRing.rotation.y = Math.PI / 2;
  part(elbow, 'Elbow Joint', elbowRing);
  const elbowAxle = cylinder(0.16, 0.95, graphite, 28);
  elbowAxle.rotation.z = Math.PI / 2;
  part(elbow, 'Elbow Joint', elbowAxle);

  const fore = cylinder(0.3, 1.55, white, 40);
  fore.position.set(0.78, 0.05, 0);
  fore.rotation.z = Math.PI / 2 + 0.18;
  part(elbow, 'Forearm', fore);
  const foreBand = cylinder(0.35, 0.16, graphite, 40);
  foreBand.position.set(0.55, 0.02, 0);
  foreBand.rotation.z = Math.PI / 2 + 0.18;
  part(elbow, 'Forearm', foreBand);

  const wrist = new THREE.Group();
  wrist.position.set(1.5, 0.18, 0);
  elbow.add(wrist);
  const wristRing = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.09, 18, 48), titanium);
  wristRing.rotation.y = Math.PI / 2;
  part(wrist, 'Wrist Assembly', wristRing);
  const wristCyl = cylinder(0.22, 0.55, white, 32);
  wristCyl.rotation.z = Math.PI / 2;
  part(wrist, 'Wrist Assembly', wristCyl);

  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.5, 0.42), graphite);
  palm.position.set(0.42, 0, 0);
  part(wrist, 'End Effector', palm);
  for (const side of [-1, 1]) {
    const finger = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.1, 0.16), white);
    finger.position.set(0.82, side * 0.18, 0);
    finger.rotation.z = side * 0.2;
    part(wrist, 'End Effector', finger);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.16), dark);
    tip.position.set(1.12, side * 0.25, 0);
    part(wrist, 'End Effector', tip);
  }

  const boltMaterial = metal(0x59616d, 0.35, 0.7);
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2;
    const bolt = cylinder(0.055, 0.06, boltMaterial, 12);
    bolt.position.set(Math.cos(angle) * 1.05, -1.37, Math.sin(angle) * 1.05);
    part(root, 'Base Mount', bolt);
  }

  root.rotation.set(0.14, -0.78, 0.46);
  root.position.set(0, 0.1, 0);
  root.scale.setScalar(1.05);
  return root;
}

export function createScene(host, options = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(host.clientWidth || 1, host.clientHeight || 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.65;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x050607, 0.025);

  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 80);
  camera.position.set(0.5, 1.7, 9.2);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 5.2;
  controls.maxDistance = 15;
  controls.minPolarAngle = 0.45;
  controls.maxPolarAngle = 2.35;
  controls.target.set(0, 0.1, 0);

  scene.add(new THREE.HemisphereLight(0xdce5f0, 0x060709, 2.6));
  scene.add(new THREE.AmbientLight(0xffffff, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 3.4);
  key.position.set(5, 8, 6);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xc8d8ea, 1.9);
  fill.position.set(-7, 2, 5);
  scene.add(fill);
  const rim = new THREE.PointLight(0xffffff, 18, 20, 2);
  rim.position.set(-2, 4, -5);
  scene.add(rim);

  const floor = new THREE.Group();
  const ringMaterial = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16 });
  const ringMaterialDim = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07 });
  for (let i = 1; i <= 7; i += 1) {
    const points = [];
    const radius = i * 0.9;
    for (let a = 0; a <= 96; a += 1) {
      const angle = (a / 96) * Math.PI * 2;
      points.push(new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius));
    }
    floor.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), i % 2 ? ringMaterial : ringMaterialDim));
  }
  for (let i = 0; i < 24; i += 1) {
    const angle = (i / 24) * Math.PI * 2;
    floor.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(Math.cos(angle) * 6.3, 0, Math.sin(angle) * 6.3),
    ]), ringMaterialDim));
  }
  floor.position.y = -1.7;
  scene.add(floor);
  const grid = new THREE.GridHelper(30, 30, 0x39414b, 0x171c22);
  grid.position.y = -1.72;
  grid.material.transparent = true;
  grid.material.opacity = 0.28;
  scene.add(grid);

  const stars = new THREE.BufferGeometry();
  const starPositions = new Float32Array(900 * 3);
  for (let i = 0; i < 900; i += 1) {
    const radius = 14 + Math.random() * 22;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    starPositions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    starPositions[i * 3 + 1] = radius * Math.cos(phi);
    starPositions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
  }
  stars.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starField = new THREE.Points(stars, new THREE.PointsMaterial({ color: 0xffffff, size: 0.035, transparent: true, opacity: 0.65, sizeAttenuation: true }));
  scene.add(starField);

  let assembly = buildAssembly();
  let loaded = null;
  let holo = true;
  const holoMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.62, blending: THREE.AdditiveBlending, depthWrite: false });
  const fitBox = new THREE.Box3().setFromObject(assembly);
  const fitSize = fitBox.getSize(new THREE.Vector3());
  const fitCenter = fitBox.getCenter(new THREE.Vector3());
  const fitRadius = Math.max(fitSize.x, fitSize.y, fitSize.z) / 2;
  const fitAspect = (host.clientWidth || 1) / (host.clientHeight || 1);
  const fitMargin = fitAspect < 1 ? 1.2 : fitAspect < 1.4 ? 1.5 : 1.75;
  const fitDistance = (fitRadius / Math.tan((camera.fov * Math.PI) / 360)) * (fitAspect < 1 ? fitMargin / fitAspect : fitMargin);
  camera.position.set(fitCenter.x + 0.6, fitCenter.y + 1.2, fitCenter.z + fitDistance);
  controls.target.copy(fitCenter);
  controls.update();
  let homePosition = camera.position.clone();
  let homeTarget = controls.target.clone();
  let disposed = false;

  const frame = new THREE.Group();
  frame.add(assembly);
  scene.add(frame);

  function resize() {
    const width = host.clientWidth || 1;
    const height = host.clientHeight || 1;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(host);

  function animate() {
    if (disposed) return;
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
  }
  setHologram(true);
  animate();

  function setHologram(value) {
    holo = Boolean(value);
    scene.traverse((node) => {
      if (!node.isMesh) return;
      if (!node.userData.baseMaterial) node.userData.baseMaterial = node.material;
      node.material = holo ? holoMaterial : node.userData.baseMaterial;
    });
    floor.visible = holo;
    starField.visible = holo;
  }

  function setWireframe(value) {
    setHologram(value);
  }

  function saveHome() {
    homePosition = camera.position.clone();
    homeTarget = controls.target.clone();
  }

  function zoomBy(factor) {
    const offset = camera.position.clone().sub(controls.target);
    const next = THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance);
    camera.position.copy(controls.target).add(offset.setLength(next));
    controls.update();
  }

  function orbitBy(dx, dy) {
    const offset = camera.position.clone().sub(controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta -= dx;
    spherical.phi = THREE.MathUtils.clamp(spherical.phi - dy, controls.minPolarAngle, controls.maxPolarAngle);
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(spherical));
    controls.update();
  }

  function resetView() {
    camera.position.copy(homePosition);
    controls.target.copy(homeTarget);
    controls.update();
  }

  function setHighlight(name) {
    scene.traverse((node) => {
      if (!node.isMesh || !node.material) return;
      const active = name && node.userData.part === name;
      node.material.emissive = new THREE.Color(active ? 0xffffff : 0x000000);
      node.material.emissiveIntensity = active ? 0.22 : 0;
    });
  }

  async function load(path) {
    if (!path) return;
    const loader = new GLTFLoader();
    const url = /^https?:|^\//.test(path) ? path : modelUrl(path);
    const gltf = await loader.loadAsync(url);
    if (disposed) return;
    if (loaded) { frame.remove(loaded); loaded = null; }
    frame.remove(assembly);
    loaded = gltf.scene;
    loaded.traverse((node) => {
      if (!node.isMesh) return;
      node.castShadow = true;
      node.receiveShadow = true;
      node.userData.baseMaterial = node.material;
      if (node.material) {
        node.material.envMapIntensity = 0.7;
        node.material.needsUpdate = true;
      }
    });
    const box = new THREE.Box3().setFromObject(loaded);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const scale = 3.4 / (Math.max(size.x, size.y, size.z) || 1);
    loaded.scale.setScalar(scale);
    loaded.position.set(-center.x * scale, -center.y * scale - 0.2, -center.z * scale);
    frame.add(loaded);
    setHologram(holo);
    const viewBox = new THREE.Box3().setFromObject(loaded);
    const viewSize = viewBox.getSize(new THREE.Vector3());
    const viewCenter = viewBox.getCenter(new THREE.Vector3());
    const viewRadius = Math.max(viewSize.x, viewSize.y, viewSize.z) / 2;
    const viewAspect = (host.clientWidth || 1) / (host.clientHeight || 1);
    const viewDistance = (viewRadius / Math.tan((camera.fov * Math.PI) / 360)) * (viewAspect < 1 ? 1.6 / viewAspect : 1.9);
    camera.position.set(viewCenter.x + 0.4, viewCenter.y + 1, viewCenter.z + viewDistance);
    controls.target.copy(viewCenter);
    controls.update();
    saveHome();
    setHologram(holo);
    options.onLoaded?.();
  }

  function dispose() {
    disposed = true;
    observer.disconnect();
    controls.dispose();
    renderer.dispose();
    if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
  }

  return { setHologram, setWireframe, setHighlight, load, dispose, resize, zoomBy, orbitBy, resetView };
}
