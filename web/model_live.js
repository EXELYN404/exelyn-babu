// Drives the live 3D build experience inside the viewport: drafting state,
// per-stage hot-swapping, camera preservation, output cards and replay.
// Everything DOM related is injected so the flow stays testable.

const DIM_UNIT = 'mm';

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function formatMs(ms) {
  const value = Number(ms) || 0;
  return value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${Math.round(value)}ms`;
}

function formatSize(size) {
  if (!Array.isArray(size) || size.length < 3) return '';
  return size.slice(0, 3).map((value) => Number(value || 0).toFixed(1)).join(' × ');
}

export function createModelLive(deps) {
  const {
    $,
    state,
    openArtifact,
    setAgent,
    mascotSay = () => {},
    toast = () => {},
    loadModels = () => {},
  } = deps;

  const build = {
    active: false,
    prompt: '',
    stages: [],
    total: 0,
    result: null,
    sawComplete: false,
    replaying: false,
  };

  function el(id) { return $(id); }

  function isOpen() {
    return el('artifact') && el('artifact').classList.contains('open') && state.artifact === 'model';
  }

  function openPanel() {
    if (!isOpen()) openArtifact('model');
  }

  function setCodeLine(line) {
    const textarea = el('model-script');
    const marker = el('pipe-line');
    if (!textarea || !marker) return;
    if (!line) { marker.hidden = true; return; }
    const style = window.getComputedStyle(textarea);
    const lineHeight = parseFloat(style.lineHeight) || 18;
    const padding = parseFloat(style.paddingTop) || 10;
    const rows = Math.max(1, Number(line) || 1);
    const offset = (rows - 1) * lineHeight - textarea.scrollTop;
    marker.hidden = false;
    marker.style.height = `${lineHeight}px`;
    marker.style.top = `${textarea.offsetTop + padding + offset}px`;
    const view = textarea.clientHeight;
    const target = (rows - 1) * lineHeight;
    if (target < textarea.scrollTop || target > textarea.scrollTop + view - lineHeight * 1.5) {
      textarea.scrollTop = Math.max(0, target - view / 2);
    }
  }

  function setLive(status, sub, count) {
    const live = el('stage-live');
    if (!live) return;
    live.hidden = false;
    el('stage-live-title').textContent = status;
    el('stage-live-sub').textContent = sub || '';
    const badge = el('stage-live-count');
    if (badge) {
      badge.textContent = count || '';
      badge.hidden = !count;
    }
    el('stage').classList.add('building');
  }

  function endLive(delay = 1600) {
    el('stage').classList.remove('building');
    setTimeout(() => {
      if (!build.active) {
        const live = el('stage-live');
        if (live) live.hidden = true;
      }
    }, delay);
  }

  function flashScan() {
    const scan = el('stage-scan');
    if (!scan) return;
    scan.hidden = false;
    scan.classList.remove('flash');
    // restart the animation on every stage
    void scan.offsetWidth;
    scan.classList.add('flash');
    setTimeout(() => {
      scan.classList.remove('flash');
      scan.hidden = true;
    }, 380);
  }

  function cameraSnapshot(viewer) {
    try {
      const orbit = typeof viewer.getCameraOrbit === 'function' ? viewer.getCameraOrbit() : null;
      const target = typeof viewer.getCameraTarget === 'function' ? viewer.getCameraTarget() : null;
      return { orbit, target, fov: viewer.getFieldOfView ? viewer.getFieldOfView() : null };
    } catch {
      return {};
    }
  }

  function restoreCamera(viewer, snapshot) {
    try {
      const { orbit, target, fov } = snapshot || {};
      // getCameraOrbit() reports radians while the cameraOrbit property expects degrees.
      if (orbit) viewer.cameraOrbit = `${(orbit.theta * 180) / Math.PI}deg ${(orbit.phi * 180) / Math.PI}deg ${orbit.radius}m`;
      if (target) viewer.cameraTarget = `${target.x}m ${target.y}m ${target.z}m`;
      if (fov) viewer.fieldOfView = `${fov}deg`;
      if (typeof viewer.jumpCameraToGoal === 'function') viewer.jumpCameraToGoal();
    } catch {}
  }

  function hotSwap(glb, png) {
    const viewer = el('viewer');
    if (!viewer || !glb) return;
    // Only keep the camera when the user moved it; otherwise let model-viewer
    // reframe each stage so the growing geometry always stays in view.
    const snapshot = build.cameraTouched ? cameraSnapshot(viewer) : null;
    if (snapshot) {
      const onLoad = () => {
        restoreCamera(viewer, snapshot);
        viewer.removeEventListener('load', onLoad);
        // model-viewer re-frames shortly after load, so re-apply for a few frames.
        requestAnimationFrame(() => restoreCamera(viewer, snapshot));
        setTimeout(() => restoreCamera(viewer, snapshot), 140);
        setTimeout(() => restoreCamera(viewer, snapshot), 420);
      };
      viewer.addEventListener('load', onLoad);
    } else {
      viewer.cameraOrbit = 'auto auto auto';
      viewer.cameraTarget = 'auto';
    }
    viewer.setAttribute('src', glb);
    if (png) viewer.setAttribute('poster', png);
    const empty = el('stage-empty');
    if (empty) empty.style.display = 'none';
    const download = el('download');
    if (download) {
      download.href = glb;
      download.setAttribute('aria-disabled', 'false');
    }
    flashScan();
  }

  function watchCamera() {
    const viewer = el('viewer');
    if (!viewer || viewer.dataset.camWatch === '1') return;
    viewer.dataset.camWatch = '1';
    viewer.addEventListener('camera-change', (event) => {
      if (event.detail && event.detail.source === 'user-interaction') build.cameraTouched = true;
    });
  }

  function beginDraft(prompt) {
    build.active = true;
    build.cameraTouched = false;
    watchCamera();
    build.stages = [];
    build.total = 0;
    build.result = null;
    build.sawComplete = false;
    build.prompt = String(prompt || '');
    openPanel();
    const steps = el('build-steps');
    if (steps) steps.textContent = '';
    const files = el('stage-files');
    if (files) files.hidden = true;
    el('stage').classList.remove('has-files');
    const empty = el('stage-empty');
    if (empty) empty.style.display = 'none';
    const pill = el('step-pill');
    if (pill) {
      pill.textContent = 'DRAFTING';
      pill.className = 'pill small live';
    }
    setLive('DRAFTING_GEOMETRY', 'Menyiapkan skrip geometri Sculta…', '');
    const textarea = el('model-script');
    if (textarea) {
      textarea.value = `# ${build.prompt.slice(0, 120)}\n# menyiapkan geometri Sculta…`;
      textarea.scrollTop = 0;
    }
    setCodeLine(2);
    setAgent('working');
    mascotSay('Building 3D!');
  }

  function pushStep(step) {
    const box = el('build-steps');
    if (!box) return;
    const row = document.createElement('div');
    row.className = `build-step ${step.ok ? 'ok' : 'err'}${step.active ? ' active' : ''}`;
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = step.kind || 'step';
    const text = document.createElement('span');
    text.textContent = `STEP ${step.index}/${step.total} · ${String(step.label || '').slice(0, 46)}`;
    row.append(kind, text);
    if (step.ms) {
      const ms = document.createElement('span');
      ms.className = 'ms';
      ms.textContent = formatMs(step.ms);
      row.append(ms);
    }
    if (!step.ok && step.error) row.title = step.error;
    box.append(row);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    for (const child of box.children) child.classList.remove('active');
    row.classList.add('active');
  }

  // Stage 1-3 of the universal pipeline (research, synthesis, visual check).
  // Shown in the same live banner so the user sees the real progress.
  function applyPipelineStage(step) {
    if (!step || !step.stage) return;
    if (!build.active && !build.prompt) build.active = true;
    openPanel();
    build.pipeline = build.pipeline || {};
    build.pipeline[step.stage] = { status: step.status, detail: step.detail || '' };
    const pill = el('step-pill');
    if (pill) {
      pill.textContent = `TAHAP ${step.index}/${step.total} · ${step.label}`;
      pill.className = 'pill small live';
    }
    const status = String(step.status || '').toUpperCase();
    setLive(`${step.label} · ${status}`, step.detail || '', `${step.index}/${step.total}`);
    const body = el('build-steps');
    if (body) {
      const row = document.createElement('div');
      const state = step.status === 'done' ? 'ok' : step.status === 'retry' ? 'err' : '';
      row.className = `build-step ${state}${step.status === 'active' ? ' active' : ''}`;
      const kind = document.createElement('span');
      kind.className = 'kind';
      kind.textContent = `TAHAP ${step.index}`;
      const text = document.createElement('span');
      text.textContent = `${step.label} · ${step.detail || step.status || ''}`.slice(0, 90);
      row.append(kind, text);
      body.append(row);
    }
  }

  function applyBuildStep(step) {
    if (!step) return;
    build.active = true;
    if (step.total) build.total = step.total;
    const textarea = el('model-script');
    if (step.script && textarea && step.script !== textarea.value) textarea.value = step.script;
    if (step.line) setCodeLine(step.line);
    pushStep(step);
    const pill = el('step-pill');
    if (pill) {
      pill.textContent = `STEP ${step.index}/${step.total}`;
      pill.className = 'pill small live';
    }
    setLive(step.ok ? 'CONSTRUCTING' : 'RETRYING', step.error || step.label || '', `${step.index}/${step.total}`);
    if (step.glb) hotSwap(step.glb, step.png);
    build.stages.push({
      index: step.index,
      total: step.total,
      label: step.label,
      kind: step.kind,
      ok: step.ok,
      ms: step.ms,
      glb: step.glb,
      png: step.png,
    });
  }

  function fileLinksHtml(result, withReplay = true) {
    const links = [
      ['GLB', result.glb || (result.files && result.files.glb), 'Web mesh', true],
      ['STL', result.stl || (result.files && result.files.stl), '3D print', false],
      ['STEP', result.step || (result.files && result.files.step), 'CAD', false],
      ['SCULTA', result.sculta || (result.files && result.files.sculta), 'Source', false],
    ]
      .filter(([, href]) => href)
      .map(([label, href, title, primary]) => `<a class="sf-btn${primary ? ' primary' : ''}" href="${escapeHtml(href)}" download title="${escapeHtml(title)}">${label}</a>`)
      .join('');
    const replay = withReplay ? '<button type="button" class="sf-btn replay" data-replay>↻ Replay Build</button>' : '';
    return links + replay;
  }

  function metaLine(result) {
    const size = formatSize(result.size);
    return [size && `${size} ${DIM_UNIT}`, result.ms && formatMs(result.ms), result.tris && `${result.tris} tris`]
      .filter(Boolean)
      .join(' · ');
  }

  function filesCardHtml(result) {
    return `
      <div class="sf-head"><b>${escapeHtml(result.name || 'model')}</b><span>${escapeHtml(metaLine(result))}</span></div>
      <div class="sf-actions">${fileLinksHtml(result)}</div>`;
  }

  function renderFiles(result) {
    const files = el('stage-files');
    if (!files || !result) return;
    files.innerHTML = filesCardHtml(result);
    files.hidden = false;
    el('stage').classList.add('has-files');
    const replay = files.querySelector('[data-replay]');
    if (replay) replay.addEventListener('click', () => replayBuild());
  }

  function finishBuild(result) {
    if (!result) return;
    const glb = result.glb || (result.files && result.files.glb);
    if (!glb) return;
    build.active = false;
    build.sawComplete = true;
    build.result = {
      name: result.name || 'model',
      glb,
      png: result.png || (result.files && result.files.png) || '',
      stl: result.stl || (result.files && result.files.stl) || '',
      step: result.step || (result.files && result.files.step) || '',
      sculta: result.sculta || (result.files && result.files.sculta) || '',
      size: result.size || null,
      tris: result.tris || 0,
      verts: result.verts || 0,
      ms: result.ms || 0,
      stages: result.stages || [],
      steps: result.steps || result.totalStages || (result.stages || []).length,
    };
    hotSwap(build.result.glb, build.result.png);
    const pill = el('step-pill');
    if (pill) {
      pill.textContent = 'COMPLETED';
      pill.className = 'pill small done';
    }
    const total = build.result.stages.length || build.result.totalStages || build.result.steps || 0;
    const label = total === 1 ? '1 langkah' : `${total} langkah`;
    setLive('COMPLETED', `${label} · ${formatMs(build.result.ms)}`, total ? `${total}/${total}` : '');
    setCodeLine(0);
    renderFiles(build.result);
    setAgent('done');
    mascotSay('Selesai!');
    toast(`Model siap · GLB/STL/STEP tersedia`);
    loadModels();
    endLive(2200);
  }

  function failBuild(result) {
    build.active = false;
    const pill = el('step-pill');
    if (pill) {
      pill.textContent = 'FAILED';
      pill.className = 'pill small';
    }
    setLive('FAILED', String((result && result.error) || 'Build gagal').slice(0, 160), `${build.stages.length}/${build.total || build.stages.length}`);
    setCodeLine(0);
    setAgent('idle');
    toast('3D build gagal', true);
    endLive(2000);
  }

  // a turn refused before it started (no provider key) must not leave the
  // viewport stuck in DRAFTING
  function cancelDraft() {
    if (!build.active) return;
    build.active = false;
    const pill = el('step-pill');
    if (pill) {
      pill.textContent = '';
      pill.className = 'pill small';
      pill.hidden = true;
    }
    const live = el('stage-live');
    if (live) live.hidden = true;
    el('stage').classList.remove('building');
    setAgent('idle');
  }

  function replayBuild() {
    const final = build.result;
    if (!final) return;
    const stages = (final.stages || []).filter((stage) => stage.glb);
    if (!stages.length) {
      toast('Tidak ada tahap untuk diputar ulang', true);
      return;
    }
    build.replaying = true;
    const files = el('stage-files');
    if (files) files.hidden = true;
    el('stage').classList.remove('has-files');
    const steps = el('build-steps');
    if (steps) steps.textContent = '';
    setLive('REPLAYING', 'Memutar ulang konstruksi…', `0/${stages.length + 1}`);
    setAgent('working');
    let index = 0;
    const tick = () => {
      if (index < stages.length) {
        const stage = stages[index];
        index += 1;
        pushStep({ ...stage, total: stages.length + 1, active: true });
        setLive('REPLAYING', stage.label || '', `${index}/${stages.length + 1}`);
        hotSwap(stage.glb, stage.png);
        const pill = el('step-pill');
        if (pill) {
          pill.textContent = `STEP ${index}/${stages.length + 1}`;
          pill.className = 'pill small live';
        }
        setTimeout(tick, 760);
        return;
      }
      build.replaying = false;
      hotSwap(final.glb, final.png);
      pushStep({ index: stages.length + 1, total: stages.length + 1, label: 'final assembly', kind: 'final', ok: true, active: true });
      const pill = el('step-pill');
      if (pill) {
        pill.textContent = 'COMPLETED';
        pill.className = 'pill small done';
      }
      setCodeLine(0);
      renderFiles(final);
      setLive('COMPLETED', `${stages.length} langkah · ${formatMs(final.ms)}`, `${stages.length}/${stages.length}`);
      setAgent('done');
      endLive(1800);
    };
    tick();
  }

  function card(result) {
    if (!result || !result.glb) return null;
    const node = document.createElement('div');
    node.className = 'model-card';
    node.innerHTML = `
      <div class="mc-head"><b>${escapeHtml(result.name || 'model')}</b><span class="pill small done">3D READY</span></div>
      <div class="mc-meta">${escapeHtml(metaLine(result))}</div>
      <div class="mc-files">${fileLinksHtml(result, false)}</div>`;
    return node;
  }

  return {
    beginDraft,
    applyPipelineStage,
    applyBuildStep,
    finishBuild,
    failBuild,
    cancelDraft,
    replayBuild,
    renderFiles,
    appendModelCard(body, result) {
      const node = card(result);
      if (node && body) body.append(node);
      return node;
    },
    isActive: () => build.active,
    current: () => build.result,
    resetTurn() { build.sawComplete = false; },
    sawComplete: () => build.sawComplete,
  };
}
