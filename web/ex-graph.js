// EX-Graph canvas: a dependency map of the workspace drawn with plain canvas
// 2D. No layout library: a sampled repulsion + spring pass keeps 400+ nodes
// interactive on a laptop, and the graph refreshes live on server sync events.

const COLORS = {
  file: '#38bdf8',
  class: '#a78bfa',
  function: '#fbbf24',
  interface: '#fb923c',
  constant: '#a1a1aa',
};

const TYPE_LABEL = {
  file: 'FILE',
  class: 'CLASS',
  function: 'FUNCTION',
  interface: 'INTERFACE',
  constant: 'CONST',
};

export function createExGraph(ctx) {
  const { $, toast, openArtifact, openFile } = ctx;
  const state = {
    mounted: false,
    nodes: [],
    edges: [],
    links: [],
    byId: new Map(),
    selected: null,
    hover: null,
    query: '',
    type: 'all',
    level: 'file',
    status: null,
    path: new Set(),
    pathEdges: [],
    zoom: 1,
    panX: 0,
    panY: 0,
    width: 0,
    height: 0,
    dpr: 1,
    dragging: null,
    panning: null,
    frame: 0,
    tick: 0,
  };

  function mount() {
    if (state.mounted) {
      resize();
      return;
    }
    state.mounted = true;
    const canvas = $('graph-canvas');
    if (!canvas) return;
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDoubleClick);
    window.addEventListener('resize', resize);
    $('graph-search').addEventListener('input', (event) => {
      state.query = event.target.value.trim().toLowerCase();
      draw();
    });
    $('graph-search').addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const hit = matches()[0];
      if (hit) select(hit);
    });
    for (const chip of document.querySelectorAll('.graph-level')) {
      chip.addEventListener('click', () => {
        state.level = chip.dataset.level || 'file';
        for (const other of document.querySelectorAll('.graph-level')) other.classList.toggle('active', other === chip);
        state.selected = null;
        state.path = new Set();
        refresh();
      });
    }
    for (const chip of document.querySelectorAll('.graph-filter')) {
      chip.addEventListener('click', () => {
        state.type = chip.dataset.type || 'all';
        for (const other of document.querySelectorAll('.graph-filter')) other.classList.toggle('active', other === chip);
        draw();
      });
    }
    const sync = $('graph-sync');
    if (sync) sync.addEventListener('click', () => syncNow());
    const reset = $('graph-reset');
    if (reset) reset.addEventListener('click', () => {
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
      state.selected = null;
      state.path = new Set();
      draw();
      renderInspector();
    });
    const trace = $('graph-trace-form');
    if (trace) trace.addEventListener('submit', (event) => {
      event.preventDefault();
      runTrace($('graph-trace-a').value, $('graph-trace-b').value);
    });
    const openBtn = $('graph-open-file');
    if (openBtn) openBtn.addEventListener('click', () => {
      const node = state.selected;
      if (!node) return;
      openArtifact('code');
      if (typeof openFile === 'function') openFile(node.file_path);
    });
    requestAnimationFrame(() => {
      resize();
      refresh();
    });
    if (typeof window !== 'undefined' && window.ResizeObserver) {
      const stage = canvas.parentElement;
      const observer = new window.ResizeObserver(() => {
        resize();
        if (state.nodes.length) {
          layout(140);
          draw();
        }
      });
      observer.observe(stage);
    }
  }

  function resize() {
    const canvas = $('graph-canvas');
    if (!canvas) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    state.dpr = Math.min(2, window.devicePixelRatio || 1);
    state.width = Math.max(280, rect.width);
    state.height = Math.max(220, rect.height);
    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    canvas.style.width = `${state.width}px`;
    canvas.style.height = `${state.height}px`;
    draw();
  }

  async function refresh(options = {}) {
    try {
      const res = await fetch(`/api/ex-graph?level=${state.level}&limit=${options.limit || 180}${options.sync ? '&sync=1' : ''}`);
      const data = await res.json();
      apply(data);
    } catch (error) {
      toast(`EX-Graph: ${error.message}`, 'error');
    }
  }

  function apply(data) {
    if (!data || !data.ok) return;
    if (state.width < 320 || state.height < 240) resize();
    state.status = data.status || state.status;
    const previous = state.byId;
    const count = (data.nodes || []).length || 1;
    state.nodes = (data.nodes || []).map((node, index) => {
      const old = previous.get(node.id);
      const angle = index * 2.399963;
      const radius = 30 + Math.sqrt(index / count) * 320;
      return {
        ...node,
        x: old ? old.x : Math.cos(angle) * radius,
        y: old ? old.y : Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      };
    });
    state.byId = new Map(state.nodes.map((node) => [node.id, node]));
    state.links = (data.edges || []).map((edge) => ({ ...edge, a: state.byId.get(edge.source), b: state.byId.get(edge.target) })).filter((edge) => edge.a && edge.b);
    state.edges = data.edges || [];
    state.truncated = Boolean(data.truncated);
    const byDegree = [...state.nodes].sort((a, b) => (b.degree || 0) - (a.degree || 0));
    state.labelMin = byDegree.length ? (byDegree[Math.min(17, byDegree.length - 1)].degree || 0) : 0;
    state.total = data.total || state.nodes.length;
    layout(340);
    draw();
    const wanted = state.pendingSelect || new URLSearchParams(window.location.search).get('node');
    if (wanted) {
      state.pendingSelect = '';
      const hit = state.byId.get(wanted) || [...state.byId.values()].find((node) => node.file_path === wanted) || [...state.byId.values()].find((node) => String(node.name).includes(wanted));
      if (hit) select(hit);
    }
    renderStats();
    if (state.selected) {
      const fresh = state.byId.get(state.selected.id);
      if (fresh) state.selected = fresh;
      renderInspector();
    }
  }

  // Force pass: grid-bucketed repulsion (O(n)) plus springs along edges, then
  // a fit transform so the drawing always fills the stage.
  function layout(iterations) {
    const nodes = state.nodes;
    if (!nodes.length) return;
    const cell = 80;
    const edgeStride = Math.max(1, Math.floor(state.links.length / 3000));
    for (let step = 0; step < iterations; step += 1) {
      const cooling = 1 - step / (iterations + 1);
      const grid = new Map();
      for (const node of nodes) {
        const key = `${Math.floor(node.x / cell)}|${Math.floor(node.y / cell)}`;
        const bucket = grid.get(key);
        if (bucket) bucket.push(node);
        else grid.set(key, [node]);
      }
      for (const node of nodes) {
        const gx = Math.floor(node.x / cell);
        const gy = Math.floor(node.y / cell);
        for (let ox = -1; ox <= 1; ox += 1) {
          for (let oy = -1; oy <= 1; oy += 1) {
            const bucket = grid.get(`${gx + ox}|${gy + oy}`);
            if (!bucket) continue;
            for (const other of bucket) {
              if (other === node) continue;
              let dx = node.x - other.x;
              let dy = node.y - other.y;
              const dist2 = dx * dx + dy * dy + 0.5;
              if (dist2 > cell * cell * 4) continue;
              const force = Math.min(40, (9000 * cooling) / dist2);
              dx *= force;
              dy *= force;
              node.vx += dx;
              node.vy += dy;
            }
          }
        }
      }
      for (let index = 0; index < state.links.length; index += edgeStride) {
        const link = state.links[index];
        const dx = link.b.x - link.a.x;
        const dy = link.b.y - link.a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (dist - 70) * 0.008;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        link.a.vx += fx;
        link.a.vy += fy;
        link.b.vx -= fx;
        link.b.vy -= fy;
      }
      for (const node of nodes) {
        node.vx *= 0.85;
        node.vy *= 0.85;
        node.x += Math.max(-20, Math.min(20, node.vx));
        node.y += Math.max(-20, Math.min(20, node.vy));
      }
    }
    const xs = nodes.map((node) => node.x);
    const ys = nodes.map((node) => node.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const pad = 56;
    const scale = Math.min(
      (state.width - pad) / Math.max(1, maxX - minX),
      (state.height - pad) / Math.max(1, maxY - minY)
    );
    const fit = Number.isFinite(scale) && scale > 0 ? Math.min(scale, 3) : 1;
    const offX = (state.width - (maxX - minX) * fit) / 2;
    const offY = (state.height - (maxY - minY) * fit) / 2;
    for (const node of nodes) {
      node.x = offX + (node.x - minX) * fit;
      node.y = offY + (node.y - minY) * fit;
    }
  }

  function matches() {
    if (!state.query) return [];
    const needle = state.query;
    return state.nodes.filter((node) => `${node.name} ${node.file_path} ${node.type}`.toLowerCase().includes(needle));
  }

  function visible(node) {
    if (state.type !== 'all' && node.type !== state.type) return false;
    return true;
  }

  function neighborsOf(id) {
    const set = new Set([id]);
    for (const link of state.links) {
      if (link.a.id === id) set.add(link.b.id);
      if (link.b.id === id) set.add(link.a.id);
    }
    return set;
  }

  function draw() {
    const canvas = $('graph-canvas');
    if (!canvas) return;
    const g = canvas.getContext('2d');
    g.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    g.clearRect(0, 0, state.width, state.height);
    const bg = g.createRadialGradient(state.width / 2, state.height / 2, 40, state.width / 2, state.height / 2, Math.max(state.width, state.height) * 0.7);
    bg.addColorStop(0, 'rgba(56,189,248,0.07)');
    bg.addColorStop(1, 'rgba(4,11,16,0)');
    g.fillStyle = bg;
    g.fillRect(0, 0, state.width, state.height);

    const focusId = state.hover || (state.selected && state.selected.id);
    const focus = focusId ? neighborsOf(focusId) : null;
    const hits = new Set(matches().map((node) => node.id));

    g.save();
    g.translate(state.panX, state.panY);
    g.scale(state.zoom, state.zoom);

    for (const link of state.links) {
      if (!visible(link.a) || !visible(link.b)) continue;
      const active = focus && (link.a.id === focusId || link.b.id === focusId);
      const inPath = state.path.size > 1 && state.path.has(link.a.id) && state.path.has(link.b.id) && state.pathEdges.some((edge) => (edge.from === link.a.id && edge.to === link.b.id) || (edge.from === link.b.id && edge.to === link.a.id));
      g.strokeStyle = inPath ? 'rgba(251,191,36,0.95)' : active ? 'rgba(125,211,252,0.6)' : 'rgba(56,189,248,0.16)';
      g.lineWidth = inPath ? 2 : active ? 1.5 : Math.min(1.6, 0.5 + (link.weight || 1) * 0.12);
      g.beginPath();
      g.moveTo(link.a.x, link.a.y);
      g.lineTo(link.b.x, link.b.y);
      g.stroke();
    }

    const placed = [];
    for (const node of state.nodes) {
      if (!visible(node)) continue;
      const dim = (focus && !focus.has(node.id)) || (state.query && !hits.has(node.id));
      const radius = Math.min(11, 3.2 + Math.sqrt(node.degree || 1) * 0.75);
      const color = COLORS[node.type] || COLORS.function;
      g.globalAlpha = dim ? 0.18 : 1;
      if (state.path.has(node.id)) {
        g.beginPath();
        g.arc(node.x, node.y, radius + 5, 0, Math.PI * 2);
        g.strokeStyle = 'rgba(251,191,36,0.9)';
        g.lineWidth = 1.6;
        g.stroke();
      }
      g.beginPath();
      g.arc(node.x, node.y, radius, 0, Math.PI * 2);
      g.fillStyle = color;
      g.shadowColor = color;
      g.shadowBlur = node.id === focusId ? 16 : 6;
      g.fill();
      g.shadowBlur = 0;
      const pinned = node.id === focusId || hits.has(node.id) || state.path.has(node.id);
      if (!dim && (pinned || (node.degree || 0) >= state.labelMin)) {
        const text = String(node.label || node.name).slice(0, 30);
        g.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        const width = g.measureText(text).width;
        const box = { x: node.x + radius + 4, y: node.y - 7, w: width, h: 14 };
        const clash = !pinned && placed.some((other) => !(box.x > other.x + other.w || box.x + box.w < other.x || box.y > other.y + other.h || box.y + box.h < other.y));
        if (!clash) {
          placed.push(box);
          g.globalAlpha = 0.92;
          g.fillStyle = '#e2f3ff';
          g.fillText(text, box.x, node.y + 3.5);
        }
      }
      g.globalAlpha = 1;
    }
    g.restore();

    if (state.truncated) {
      g.fillStyle = 'rgba(148,197,226,0.6)';
      g.font = '11px ui-monospace, monospace';
      g.fillText(`top ${state.nodes.length} / ${state.total} node · gunakan pencarian untuk node lain`, 14, state.height - 12);
    }
  }

  function renderStats() {
    const box = $('graph-stats');
    if (!box) return;
    const status = state.status || {};
    box.textContent = `${status.nodes ?? 0} nodes · ${status.edges ?? 0} edges · ${status.files ?? 0} files${status.last_sync_ms ? ` · ${status.last_sync_ms}ms` : ''}`;
  }

  function renderInspector() {
    const box = $('graph-inspector');
    if (!box) return;
    const node = state.selected;
    if (!node) {
      box.innerHTML = '<p class="graph-empty">Klik node untuk melihat dependensi. Pencarian menyorot node, Enter membuka node teratas.</p>';
      return;
    }
    box.innerHTML = `
      <div class="graph-node-head">
        <span class="graph-dot" style="background:${COLORS[node.type] || COLORS.function}"></span>
        <b>${escapeHtml(node.name)}</b>
        <span class="graph-kind">${TYPE_LABEL[node.type] || node.type}</span>
      </div>
      <p class="graph-sig">${escapeHtml(node.signature || '')}</p>
      <p class="graph-path">${escapeHtml(node.file_path)}:${node.start_line}–${node.end_line}</p>
      <div class="graph-actions">
        <button type="button" id="graph-open-file" class="chip">Buka file</button>
        <button type="button" id="graph-neighbors" class="chip">Muat tetangga</button>
      </div>
      <div id="graph-relations" class="graph-relations"></div>`;
    const openBtn = $('graph-open-file');
    if (openBtn) openBtn.addEventListener('click', () => {
      openArtifact('code');
      if (typeof openFile === 'function') openFile(node.file_path);
    });
    const neighborsBtn = $('graph-neighbors');
    if (neighborsBtn) neighborsBtn.addEventListener('click', () => loadRelations(node));
    loadRelations(node);
  }

  async function loadRelations(node) {
    const box = $('graph-relations');
    if (!box) return;
    box.innerHTML = '<p class="graph-empty">memuat…</p>';
    try {
      const res = await fetch(`/api/ex-graph/node?id=${encodeURIComponent(node.id)}&depth=1`);
      const data = await res.json();
      if (!data.ok) {
        box.innerHTML = `<p class="graph-empty">${escapeHtml(data.error || 'tidak ditemukan')}</p>`;
        return;
      }
      const row = (item, direction) => `
        <li data-id="${escapeHtml(item.id)}">
          <span class="rel ${direction}">${escapeHtml(item.relation)}</span>
          <b>${escapeHtml(item.name)}</b>
          <small>${escapeHtml(item.file_path)}:${item.line}</small>
        </li>`;
      box.innerHTML = `
        <h4>Callers <span>${data.callers.length}</span></h4>
        <ul class="rel-list">${data.callers.map((item) => row(item, 'in')).join('') || '<li class="graph-empty">tidak ada</li>'}</ul>
        <h4>Dependencies <span>${data.dependencies.length}</span></h4>
        <ul class="rel-list">${data.dependencies.map((item) => row(item, 'out')).join('') || '<li class="graph-empty">tidak ada</li>'}</ul>`;
      for (const item of box.querySelectorAll('li[data-id]')) {
        item.addEventListener('click', () => {
          const target = state.byId.get(item.dataset.id);
          if (target) select(target);
        });
      }
    } catch (error) {
      box.innerHTML = `<p class="graph-empty">${escapeHtml(error.message)}</p>`;
    }
  }

  function select(node) {
    state.selected = node;
    state.path = new Set();
    state.pathEdges = [];
    renderInspector();
    draw();
    const hit = state.nodes.indexOf(node);
    if (hit === -1) return;
    const targetX = state.width / 2 - node.x * state.zoom;
    const targetY = state.height / 2 - node.y * state.zoom;
    state.panX = targetX;
    state.panY = targetY;
    draw();
  }

  async function runTrace(source, target) {
    if (!source || !target) {
      toast('Isi dua node untuk trace', 'warn');
      return;
    }
    try {
      const res = await fetch(`/api/ex-graph/trace?a=${encodeURIComponent(source)}&b=${encodeURIComponent(target)}`);
      const data = await res.json();
      if (!data.ok) {
        toast(data.error || 'trace gagal', 'warn');
        return;
      }
      if (!data.found) {
        toast('Tidak ada jalur antara dua node itu', 'warn');
        return;
      }
      state.path = new Set(data.path.map((node) => node.id));
      state.pathEdges = data.edges;
      state.selected = state.byId.get(data.path[0].id) || null;
      draw();
      const box = $('graph-inspector');
      if (box) {
        box.innerHTML = `<div class="graph-node-head"><b>Trace</b><span class="graph-kind">${data.hops} hop</span></div>
          <ol class="graph-trace">${data.path.map((node) => `<li><b>${escapeHtml(node.name)}</b><small>${escapeHtml(node.file_path)}:${node.start_line}</small></li>`).join('')}</ol>`;
      }
    } catch (error) {
      toast(`EX-Graph: ${error.message}`, 'error');
    }
  }

  async function syncNow() {
    const button = $('graph-sync');
    if (button) button.disabled = true;
    try {
      const res = await fetch(`/api/ex-graph?sync=1&level=${state.level}&limit=180`);
      const data = await res.json();
      apply(data);
      toast(`EX-Graph synced: ${data.status ? data.status.nodes : 0} nodes`, 'success');
    } catch (error) {
      toast(`EX-Graph: ${error.message}`, 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  function point(event) {
    const canvas = $('graph-canvas');
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left - state.panX) / state.zoom,
      y: (event.clientY - rect.top - state.panY) / state.zoom,
    };
  }

  function nodeAt(position) {
    let best = null;
    let bestDist = 18;
    for (const node of state.nodes) {
      if (!visible(node)) continue;
      const dist = Math.hypot(node.x - position.x, node.y - position.y);
      if (dist < bestDist) {
        best = node;
        bestDist = dist;
      }
    }
    return best;
  }

  function onMove(event) {
    if (state.dragging) {
      const position = point(event);
      state.dragging.x = position.x;
      state.dragging.y = position.y;
      draw();
      return;
    }
    if (state.panning) {
      state.panX += event.movementX;
      state.panY += event.movementY;
      draw();
      return;
    }
    const hit = nodeAt(point(event));
    const id = hit ? hit.id : null;
    if (id !== state.hover) {
      state.hover = id;
      const canvas = $('graph-canvas');
      canvas.style.cursor = hit ? 'pointer' : 'grab';
      draw();
    }
  }

  function onDown(event) {
    const hit = nodeAt(point(event));
    if (hit) state.dragging = hit;
    else state.panning = { x: event.clientX, y: event.clientY };
    const canvas = $('graph-canvas');
    if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
  }

  function onUp() {
    if (state.dragging) {
      select(state.dragging);
      state.dragging = null;
    }
    state.panning = null;
  }

  function onLeave() {
    state.hover = null;
    state.dragging = null;
    state.panning = null;
    draw();
  }

  function onWheel(event) {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 0.9;
    state.zoom = Math.max(0.25, Math.min(4, state.zoom * factor));
    draw();
  }

  function onDoubleClick(event) {
    const hit = nodeAt(point(event));
    if (!hit) return;
    openArtifact('code');
    if (typeof openFile === 'function') openFile(hit.file_path);
  }

  function onServerSync(payload) {
    if (!payload) return;
    if (payload.state === 'indexing') {
      const box = $('graph-stats');
      if (box) box.textContent = 'indexing workspace…';
      return;
    }
    if (payload.nodes != null) refresh();
  }

  function selectById(id) {
    const node = state.byId.get(id);
    if (node) select(node);
    else state.pendingSelect = id;
  }

  return { mount, refresh, select, selectById, runTrace, onServerSync, state };
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}
