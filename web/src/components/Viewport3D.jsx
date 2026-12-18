import { useEffect, useRef, useState } from 'preact/hooks';

const CALL_OUTS = [
  { key: 'joint', side: 'left', anchor: [-0.9, 0.48, 0.48] },
  { key: 'clearance', side: 'right', anchor: [1.18, 0.16, 0.42] },
  { key: 'poly', side: 'right', anchor: [0.3, -0.62, 0.7] },
];

export default function Viewport3D({ stats, onStats, model, wireframe = false, highlight = '', onParts }) {
  const host = useRef(null);
  const statsRef = useRef(onStats);
  const modelRef = useRef(model);
  const wireframeRef = useRef(wireframe);
  const highlightRef = useRef(highlight);
  const partsRef = useRef(onParts);
  const loadModelRef = useRef(() => {});
  const applyWireframeRef = useRef(() => {});
  const applyHighlightRef = useRef(() => {});
  const [failed, setFailed] = useState(false);
  const [modelError, setModelError] = useState('');
  statsRef.current = onStats;
  modelRef.current = model;
  wireframeRef.current = wireframe;
  highlightRef.current = highlight;
  partsRef.current = onParts;

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    Promise.all([
      import('three'),
      import('three/examples/jsm/environments/RoomEnvironment.js'),
      import('three/examples/jsm/loaders/GLTFLoader.js'),
    ]).then(([THREE, { RoomEnvironment }, { GLTFLoader }]) => {
      if (disposed || !host.current) return;
      const el = host.current;
      let renderer;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
      } catch {
        setFailed(true);
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
      renderer.setClearColor(0x050507, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.2;
      renderer.domElement.className = 'viewport-webgl';
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.fog = new THREE.FogExp2(0x050507, 0.048);
      const pmrem = new THREE.PMREMGenerator(renderer);
      const environment = pmrem.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = environment.texture;
      scene.environmentIntensity = 0.62;

      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 80);
      camera.position.set(0.45, 2.7, 10.2);
      camera.lookAt(0, 0, 0);

      scene.add(new THREE.HemisphereLight(0xaeb6c4, 0x050507, 0.7));
      scene.add(new THREE.AmbientLight(0xffffff, 0.24));

      const key = new THREE.DirectionalLight(0xffffff, 2.45);
      key.position.set(4.5, 6.5, 4.2);
      scene.add(key);

      const fill = new THREE.DirectionalLight(0x93c5fd, 0.7);
      fill.position.set(-4.5, 1.6, 2.4);
      scene.add(fill);

      const rim = new THREE.DirectionalLight(0xffffff, 1.05);
      rim.position.set(-1.2, 2.8, -5.4);
      scene.add(rim);

      const warm = new THREE.PointLight(0xd9c7a7, 5.2, 10, 2);
      warm.position.set(2.4, -0.8, 2.6);
      scene.add(warm);

      const titanium = new THREE.MeshStandardMaterial({ color: 0xa8adb6, metalness: 0.9, roughness: 0.34 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x242832, metalness: 0.7, roughness: 0.44 });
      const steel = new THREE.MeshStandardMaterial({ color: 0xd0d4da, metalness: 0.95, roughness: 0.26 });
      const recess = new THREE.MeshStandardMaterial({ color: 0x0b0d12, metalness: 0.52, roughness: 0.6 });
      const accent = new THREE.MeshStandardMaterial({ color: 0x6b7382, metalness: 0.86, roughness: 0.36 });

      const group = new THREE.Group();
      group.rotation.set(-0.08, -0.35, 0.24);
      group.scale.setScalar(0.72);
      scene.add(group);

      const loaded = new THREE.Group();
      loaded.visible = false;
      scene.add(loaded);

      const add = (geometry, material, position = [0, 0, 0], rotation = [0, 0, 0]) => {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(...position);
        mesh.rotation.set(...rotation);
        group.add(mesh);
        return mesh;
      };

      const xAxis = [0, 0, Math.PI / 2];
      const zAxis = [Math.PI / 2, 0, 0];

      add(new THREE.CylinderGeometry(0.18, 0.18, 3.75, 40), titanium, [0, 0, 0], xAxis);
      add(new THREE.BoxGeometry(0.92, 0.64, 0.64), dark, [0, 0, 0]);
      add(new THREE.CylinderGeometry(0.32, 0.32, 0.16, 40), accent, [0.46, 0, 0], xAxis);
      add(new THREE.CylinderGeometry(0.32, 0.32, 0.16, 40), accent, [-0.46, 0, 0], xAxis);
      add(new THREE.TorusGeometry(0.33, 0.035, 12, 48), steel, [0, 0, 0], [0, Math.PI / 2, 0]);

      for (const side of [-1, 1]) {
        const x = side * 0.98;
        add(new THREE.TorusGeometry(0.37, 0.068, 16, 48), steel, [x, 0, 0], [0, Math.PI / 2, 0]);
        add(new THREE.BoxGeometry(0.6, 0.13, 0.16), titanium, [side * 0.66, 0.23, 0]);
        add(new THREE.BoxGeometry(0.6, 0.13, 0.16), titanium, [side * 0.66, -0.23, 0]);
        add(new THREE.CylinderGeometry(0.068, 0.068, 0.66, 24), steel, [x, 0, 0], zAxis);
        add(new THREE.CylinderGeometry(0.19, 0.19, 0.26, 32), recess, [x, 0, 0], xAxis);
        add(new THREE.TorusGeometry(0.19, 0.035, 12, 32), accent, [x, 0, 0], [0, Math.PI / 2, 0]);
      }

      const gear = new THREE.Group();
      gear.position.set(-0.12, 0, 0);
      group.add(gear);
      const gearBody = new THREE.Mesh(new THREE.CylinderGeometry(0.53, 0.53, 0.16, 48), accent);
      gearBody.rotation.z = Math.PI / 2;
      gear.add(gearBody);
      for (let i = 0; i < 22; i += 1) {
        const angle = (i / 22) * Math.PI * 2;
        const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.1, 0.13), accent);
        tooth.position.set(0, Math.cos(angle) * 0.56, Math.sin(angle) * 0.56);
        tooth.rotation.x = -angle;
        gear.add(tooth);
      }
      add(new THREE.CylinderGeometry(0.23, 0.23, 0.22, 32), dark, [-0.12, 0, 0], xAxis);

      add(new THREE.CylinderGeometry(0.16, 0.23, 0.58, 32), dark, [1.72, 0, 0], xAxis);
      add(new THREE.CylinderGeometry(0.1, 0.14, 0.32, 24), steel, [2.04, 0, 0], xAxis);
      for (let i = 0; i < 3; i += 1) {
        const angle = (i / 3) * Math.PI * 2;
        add(new THREE.BoxGeometry(0.1, 0.56, 0.12), titanium, [2.18, Math.cos(angle) * 0.22, Math.sin(angle) * 0.22], [angle, 0, 0.46]);
        add(new THREE.BoxGeometry(0.08, 0.18, 0.1), steel, [2.32, Math.cos(angle) * 0.38, Math.sin(angle) * 0.38], [angle, 0, 0.92]);
      }

      add(new THREE.CylinderGeometry(0.34, 0.44, 0.5, 40), dark, [-1.84, 0, 0], xAxis);
      add(new THREE.CylinderGeometry(0.57, 0.57, 0.1, 48), accent, [-2.1, 0, 0], xAxis);
      for (let i = 0; i < 6; i += 1) {
        const angle = (i / 6) * Math.PI * 2;
        add(new THREE.CylinderGeometry(0.04, 0.04, 0.16, 12), steel, [-2.17, Math.cos(angle) * 0.42, Math.sin(angle) * 0.42], xAxis);
      }

      const partSpecs = [
        { name: 'Base_Mount_Titanium', match: (x) => x < -1.3 },
        { name: 'End_Effector_Gripper', match: (x) => x > 1.35 },
        { name: 'Joint_B12_Actuator', match: (x) => Math.abs(x) > 0.6 },
      ];
      const partGroups = new Map();
      for (const spec of partSpecs) {
        const part = new THREE.Group();
        part.name = spec.name;
        group.add(part);
        partGroups.set(spec.name, part);
      }
      const mainPart = new THREE.Group();
      mainPart.name = 'Main_Arm_Segment_01';
      group.add(mainPart);
      partGroups.set(mainPart.name, mainPart);
      const movable = [];
      group.updateMatrixWorld(true);
      group.traverse((object) => { if (object.isMesh) movable.push(object); });
      for (const mesh of movable) {
        const x = mesh.getWorldPosition(new THREE.Vector3()).x;
        const spec = partSpecs.find((item) => item.match(x));
        (spec ? partGroups.get(spec.name) : mainPart).attach(mesh);
      }
      for (const child of [...group.children]) {
        if (child.isGroup && child.children.length === 0) group.remove(child);
      }

      const proceduralParts = [
        'Base_Mount_Titanium',
        'Main_Arm_Segment_01',
        'Joint_B12_Actuator',
        'End_Effector_Gripper',
      ].map((name) => ({ name, type: 'mesh' }));
      partsRef.current?.(proceduralParts);

      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(18, 18),
        new THREE.MeshStandardMaterial({ color: 0x07080b, metalness: 0.2, roughness: 0.94, transparent: true, opacity: 0.55 }),
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = -1.32;
      scene.add(floor);

      const grid = new THREE.GridHelper(18, 36, 0x1a1d26, 0x101218);
      grid.position.y = -1.3;
      const gridMaterial = Array.isArray(grid.material) ? grid.material[0] : grid.material;
      if (gridMaterial) {
        gridMaterial.transparent = true;
        gridMaterial.opacity = 0.5;
      }
      scene.add(grid);

      const callouts = [...el.parentElement.querySelectorAll('[data-callout]')];
      const projected = new THREE.Vector3();

      const updateCallouts = () => {
        const width = el.clientWidth;
        const height = el.clientHeight;
        group.updateMatrixWorld();
        for (const node of callouts) {
          const config = CALL_OUTS.find((item) => item.key === node.dataset.callout);
          if (!config) continue;
          projected.set(...config.anchor).applyMatrix4(group.matrixWorld).project(camera);
          const visible = projected.z < 1;
          node.style.opacity = visible ? '1' : '0';
          const x = (projected.x * 0.5 + 0.5) * width;
          const y = (-projected.y * 0.5 + 0.5) * height;
          node.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
          const pillWidth = node.querySelector('.callout-pill')?.offsetWidth || 0;
          node.classList.toggle('flip-left', config.side === 'right' && x + 42 + pillWidth > width - 8);
          node.classList.toggle('flip-right', config.side === 'left' && x - 42 - pillWidth < 8);
        }
      };

      let frame = 0;
      const render = () => {
        renderer.render(scene, camera);
        updateCallouts();
      };
      const requestRender = () => {
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          render();
        });
      };

      let highlightHelper = null;
      const applyHighlight = (name) => {
        group.traverse((object) => {
          if (!object.isMesh) return;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            if (material?.emissive) {
              material.emissive.setHex(0x000000);
              material.emissiveIntensity = 0;
            }
          }
        });
        loaded.traverse((object) => {
          if (!object.isMesh) return;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            if (material?.emissive) {
              material.emissive.setHex(0x000000);
              material.emissiveIntensity = 0;
            }
          }
        });
        if (highlightHelper) {
          scene.remove(highlightHelper);
          highlightHelper.geometry?.dispose?.();
          highlightHelper.material?.dispose?.();
          highlightHelper = null;
        }
        if (!name) { requestRender(); return; }
        const target = partGroups.get(name) || loaded.getObjectByName(name);
        if (!target) { requestRender(); return; }
        target.traverse((object) => {
          if (!object.isMesh) return;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            if (material?.emissive) {
              material.emissive.setHex(0x93c5fd);
              material.emissiveIntensity = 0.38;
            }
          }
        });
        highlightHelper = new THREE.BoxHelper(target, 0x93c5fd);
        highlightHelper.material.transparent = true;
        highlightHelper.material.opacity = 0.65;
        scene.add(highlightHelper);
        requestRender();
      };
      applyHighlightRef.current = applyHighlight;

      const applyWireframe = (on) => {
        group.traverse((object) => {
          if (!object.isMesh) return;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            if (!material) continue;
            material.wireframe = Boolean(on);
            material.needsUpdate = true;
          }
        });
        loaded.traverse((object) => {
          if (!object.isMesh) return;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            if (!material) continue;
            material.wireframe = Boolean(on);
            material.needsUpdate = true;
          }
        });
        requestRender();
      };
      applyWireframeRef.current = applyWireframe;

      const resize = () => {
        const width = el.clientWidth || 1;
        const height = el.clientHeight || 1;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        group.scale.setScalar(width / height < 1 ? 0.5 : 0.72);
        requestRender();
      };

      const observer = new ResizeObserver(resize);
      observer.observe(el);
      resize();

      let dragging = false;
      let startX = 0;
      let startY = 0;
      let baseX = group.rotation.x;
      let baseY = group.rotation.y;
      let orbitTarget = group;

      const onDown = (event) => {
        dragging = true;
        startX = event.clientX;
        startY = event.clientY;
        baseX = orbitTarget.rotation.x;
        baseY = orbitTarget.rotation.y;
        renderer.domElement.setPointerCapture?.(event.pointerId);
      };
      const onMove = (event) => {
        if (!dragging) return;
        orbitTarget.rotation.y = baseY + (event.clientX - startX) * 0.007;
        orbitTarget.rotation.x = Math.max(-0.55, Math.min(0.55, baseX + (event.clientY - startY) * 0.005));
        requestRender();
      };
      const onUp = (event) => {
        dragging = false;
        renderer.domElement.releasePointerCapture?.(event.pointerId);
      };
      const onWheel = (event) => {
        event.preventDefault();
        const scale = event.deltaY > 0 ? 1.06 : 0.94;
        camera.position.multiplyScalar(scale);
        camera.position.clampLength(5.2, 9.8);
        camera.lookAt(0, 0, 0);
        requestRender();
      };

      renderer.domElement.addEventListener('pointerdown', onDown);
      renderer.domElement.addEventListener('pointermove', onMove);
      renderer.domElement.addEventListener('pointerup', onUp);
      renderer.domElement.addEventListener('pointercancel', onUp);
      renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

      let triangles = 0;
      group.traverse((object) => {
        if (!object.isMesh) return;
        const index = object.geometry.index;
        triangles += index ? index.count / 3 : (object.geometry.attributes.position?.count || 0) / 3;
      });
      const proceduralStats = { polys: triangles > 1000 ? `${(triangles / 1000).toFixed(1)}K` : Math.round(triangles), manifold: true };

      const clearLoaded = () => {
        loaded.traverse((object) => {
          if (!object.isMesh) return;
          object.geometry?.dispose?.();
          if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose?.());
          else object.material?.dispose?.();
        });
        loaded.clear();
        loaded.visible = false;
      };

      const loadModel = (entry) => {
        clearLoaded();
        setModelError('');
        const hasModel = Boolean(entry?.glb);
        group.visible = !hasModel;
        orbitTarget = hasModel ? loaded : group;
        if (hasModel) loaded.rotation.set(-0.08, -0.35, 0.24);
        for (const node of callouts) node.style.display = hasModel ? 'none' : '';
        if (!hasModel) {
          statsRef.current?.(proceduralStats);
          partsRef.current?.(proceduralParts);
          applyWireframe(wireframeRef.current);
          applyHighlight(highlightRef.current);
          requestRender();
          return;
        }
        const loader = new GLTFLoader();
        loader.load(entry.glb, (gltf) => {
          if (disposed) return;
          const root = gltf.scene;
          root.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(root);
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          const fit = 3.4 / (Math.max(size.x, size.y, size.z) || 1);
          root.position.sub(center);
          const holder = new THREE.Group();
          holder.add(root);
          holder.scale.setScalar(fit);
          holder.position.y = -1.3 + (size.y * fit) / 2;
          holder.rotation.y = -0.45;
          loaded.add(holder);
          loaded.visible = true;
          let count = 0;
          root.traverse((object) => {
            if (!object.isMesh) return;
            const index = object.geometry.index;
            count += index ? index.count / 3 : (object.geometry.attributes.position?.count || 0) / 3;
            const materials = Array.isArray(object.material) ? object.material : [object.material];
            for (const material of materials) {
              if (!material) continue;
              if (material.color && !material.map && material.color.r > 0.92 && material.color.g > 0.92 && material.color.b > 0.92) {
                material.color.set(0x9aa1ac);
              }
              if ('metalness' in material) material.metalness = 0.55;
              if ('roughness' in material) material.roughness = 0.4;
              material.envMapIntensity = 0.65;
              material.needsUpdate = true;
            }
          });
          statsRef.current?.({ polys: count > 1000 ? `${(count / 1000).toFixed(1)}K` : Math.round(count), manifold: true });
          const loadedParts = [];
          root.traverse((object) => {
            if (object === root) return;
            if ((object.isMesh || object.isGroup) && object.name) loadedParts.push({ name: object.name, type: object.isMesh ? 'mesh' : 'group' });
          });
          partsRef.current?.(loadedParts.slice(0, 80));
          applyWireframe(wireframeRef.current);
          applyHighlight(highlightRef.current);
          requestRender();
        }, undefined, () => {
          if (disposed) return;
          setModelError('Model gagal dimuat.');
          group.visible = true;
          for (const node of callouts) node.style.display = '';
          requestRender();
        });
      };
      loadModelRef.current = loadModel;

      loadModel(modelRef.current);
      render();

      cleanup = () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
        renderer.domElement.removeEventListener('pointerdown', onDown);
        renderer.domElement.removeEventListener('pointermove', onMove);
        renderer.domElement.removeEventListener('pointerup', onUp);
        renderer.domElement.removeEventListener('pointercancel', onUp);
        renderer.domElement.removeEventListener('wheel', onWheel);
        scene.traverse((object) => {
          object.geometry?.dispose?.();
          if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose?.());
          else object.material?.dispose?.();
        });
        environment.dispose();
        pmrem.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    }).catch(() => setFailed(true));

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  useEffect(() => {
    loadModelRef.current?.(model);
  }, [model?.name]);

  useEffect(() => {
    applyWireframeRef.current?.(wireframe);
  }, [wireframe]);

  useEffect(() => {
    applyHighlightRef.current?.(highlight);
  }, [highlight]);

  return (
    <div class="viewport-wrap" aria-label="3D studio viewport">
      <div ref={host} class="viewport-host" />
      <div class="viewport-vignette" aria-hidden="true" />
      {model ? <div class="viewport-model-tag mono"><span class="status-dot is-live" />{model.name}</div> : null}
      {modelError ? <div class="viewport-model-error mono">{modelError}</div> : null}
      {failed ? (
        <div class="viewport-fallback" aria-hidden="true">
          <svg viewBox="0 0 420 300" fill="none" stroke="currentColor" stroke-width="1.1">
            <path d="M210 34 338 106v136L210 314 82 242V106L210 34Z" opacity=".55" />
            <path d="m82 106 128 72 128-72M210 178v136" opacity=".35" />
            <circle cx="210" cy="178" r="54" opacity=".55" />
            <circle cx="210" cy="178" r="28" opacity=".35" />
            <path d="M156 178h108M210 124v108" opacity=".25" />
          </svg>
          <span class="mono">WEBGL UNAVAILABLE · WIREFRAME MODE</span>
        </div>
      ) : null}
      <div class="callout side-left" data-callout="joint">
        <span class="callout-dot" />
        <span class="callout-line" />
        <span class="callout-pill">Joint B-12 • 42.5°</span>
      </div>
      <div class="callout side-right" data-callout="clearance">
        <span class="callout-dot" />
        <span class="callout-line" />
        <span class="callout-pill">Clearance: 0.15mm</span>
      </div>
      <div class="callout side-right" data-callout="poly">
        <span class="callout-dot" />
        <span class="callout-line" />
        <span class="callout-pill">{stats?.polys || '18.6K'} polys • {stats?.manifold === false ? 'Open mesh' : 'Manifold'}</span>
      </div>
      <div class="axis-gizmo" aria-hidden="true">
        <svg viewBox="0 0 54 54" fill="none" stroke="currentColor" stroke-width="1">
          <path d="M27 45V16M27 45 11 51M27 45l16 6" opacity=".75" />
          <path d="m27 16-2.6 3.4M27 16l2.6 3.4" opacity=".75" />
          <circle cx="27" cy="45" r="1.2" fill="currentColor" stroke="none" />
        </svg>
        <span class="axis-y mono">Y</span>
        <span class="axis-x mono">X</span>
        <span class="axis-z mono">Z</span>
      </div>
      <div class="viewport-hint mono">DRAG TO ORBIT · SCROLL TO ZOOM</div>
    </div>
  );
}
