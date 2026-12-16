import { drawAvatar, drawLogo, drawCubeSprite } from '/pixel.js';

const $ = (id) => document.getElementById(id);
const els = {
  sessions: $('sessions'),
  newSession: $('new-session'),
  chatTitle: $('chat-title'),
  chatMeta: $('chat-meta'),
  messages: $('messages'),
  composer: $('composer'),
  input: $('input'),
  state: $('agent-state'),
  avatar: $('avatar'),
  logo: $('logo'),
  connDot: $('conn-dot'),
  connLabel: $('conn-label'),
  sideModel: $('side-model'),
  viewer: $('viewer'),
  stageEmpty: $('stage-empty'),
  emptySprite: $('empty-sprite'),
  wire: $('wire'),
  download: $('download'),
  modelForm: $('model-form'),
  modelScript: $('model-script'),
  modelName: $('model-name'),
  models: $('models'),
  toolSearch: $('tool-search'),
  toolList: $('tool-list'),
  toolCount: $('tool-count'),
  scultaState: $('sculta-state'),
  toast: $('toast'),
};

let agentState = 'idle';
let currentSession = '';
let sessionsCache = [];
let toolsCache = [];
let toastTimer = 0;

function setState(next) {
  agentState = next;
  els.state.dataset.state = next;
  els.state.textContent = next.toUpperCase();
}

function toast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.classList.toggle('error', isError);
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 3400);
}

function timeLabel(ts) {
  return new Date(Number(ts) || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function addMessage(role, text, ts, typing = false) {
  const node = document.createElement('div');
  node.className = `msg ${role === 'user' ? 'user' : 'agent'}${typing ? ' typing' : ''}`;
  const meta = document.createElement('div');
  meta.className = 'meta';
  const who = document.createElement('span');
  who.className = 'who';
  who.textContent = role === 'user' ? 'YOU' : 'EXELYN';
  const stamp = document.createElement('span');
  stamp.className = 'ts';
  stamp.textContent = timeLabel(ts);
  meta.append(who, stamp);
  const body = document.createElement('div');
  body.className = 'body';
  body.textContent = text;
  if (role !== 'user') {
    const speak = document.createElement('button');
    speak.type = 'button';
    speak.className = 'speak';
    speak.textContent = '♪';
    speak.title = 'Bacakan (TTS)';
    speak.addEventListener('click', async () => {
      const value = body.textContent.trim();
      if (!value) return;
      try {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: value }),
        });
        if (!res.ok) throw new Error('TTS tidak tersedia');
        const url = URL.createObjectURL(await res.blob());
        const audio = new Audio(url);
        audio.addEventListener('ended', () => URL.revokeObjectURL(url));
        await audio.play();
      } catch (err) {
        toast(`TTS: ${err.message}`, true);
      }
    });
    meta.append(speak);
  }
  node.append(meta, body);
  els.messages.append(node);
  els.messages.scrollTop = els.messages.scrollHeight;
  return node;
}

function renderSessions() {
  els.sessions.textContent = '';
  if (!sessionsCache.length) {
    const empty = document.createElement('div');
    empty.className = 'session';
    empty.textContent = 'Belum ada sesi';
    els.sessions.append(empty);
    return;
  }
  for (const item of sessionsCache) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `session${item.id === currentSession ? ' active' : ''}`;
    const title = document.createElement('b');
    title.textContent = item.title || 'Sesi';
    const meta = document.createElement('span');
    meta.textContent = `${item.count || 0} pesan · ${new Date(item.updatedAt).toLocaleDateString()}`;
    button.append(title, meta);
    button.addEventListener('click', () => openSession(item.id));
    els.sessions.append(button);
  }
}

async function loadSessions() {
  try {
    const res = await fetch('/api/sessions', { cache: 'no-store' });
    const data = await res.json();
    sessionsCache = data.sessions || [];
    els.connDot.className = 'dot ok';
    els.connLabel.textContent = 'CONNECTED';
    renderSessions();
  } catch {
    els.connDot.className = 'dot bad';
    els.connLabel.textContent = 'OFFLINE';
  }
}

async function openSession(id) {
  currentSession = id || '';
  try {
    const res = await fetch(`/api/session?id=${encodeURIComponent(currentSession)}`, { cache: 'no-store' });
    const session = await res.json();
    currentSession = session.id === 'default' ? '' : session.id;
    els.chatTitle.textContent = session.title || 'Sesi baru';
    els.chatMeta.textContent = `${(session.messages || []).length} pesan`;
    els.messages.textContent = '';
    if (!session.messages || !session.messages.length) {
      addMessage('agent', 'Sesi siap. Kirim perintah, atau buka tab 3D MODEL untuk membuat model.', Date.now());
    } else {
      for (const msg of session.messages.slice(-60)) {
        addMessage(msg.role === 'user' ? 'user' : 'agent', String(msg.content || ''), msg.ts);
      }
    }
    renderSessions();
  } catch (err) {
    toast(`Session error: ${err.message}`, true);
  }
}

async function newSession() {
  try {
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Sesi baru' }),
    });
    const created = await res.json();
    await loadSessions();
    await openSession(created.id);
    els.input.focus();
  } catch (err) {
    toast(`Gagal membuat sesi: ${err.message}`, true);
  }
}

function extractText(line) {
  try {
    const data = JSON.parse(line);
    if (typeof data === 'string') return data;
    const pick = data.message || data.output || data.content || data.text || data.result;
    if (typeof pick === 'string') return pick;
    if (Array.isArray(data.content)) return data.content.map((part) => part.text || '').join('');
    return '';
  } catch {
    return line.startsWith('{') ? '' : line;
  }
}

async function sendMessage(text) {
  addMessage('user', text, Date.now());
  const bubble = addMessage('agent', '', Date.now(), true);
  const body = bubble.querySelector('.body');
  setState('thinking');
  try {
    const res = await fetch('/api/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, sessionId: currentSession }),
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let done = false;
    while (!done) {
      const chunk = await reader.read();
      done = chunk.done;
      if (chunk.value) buffer += decoder.decode(chunk.value, { stream: true });
      let cut = buffer.indexOf('\n\n');
      while (cut >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        cut = buffer.indexOf('\n\n');
        let event = 'message';
        let payload = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) payload += line.slice(5).trim();
        }
        if (!payload) continue;
        if (event === 'log') {
          try {
            const piece = extractText(JSON.parse(payload).line || '');
            if (piece) {
              body.textContent += (body.textContent ? '\n' : '') + piece;
              setState('working');
            }
          } catch {}
        } else if (event === 'stderr') {
          const line = JSON.parse(payload).line || '';
          if (/error/i.test(line)) body.textContent += `\n${line}`;
        } else if (event === 'final') {
          const info = JSON.parse(payload);
          if (!info.ok && !body.textContent) body.textContent = info.error || 'Agent gagal menyelesaikan permintaan.';
          setState(info.ok ? 'done' : 'idle');
        }
      }
    }
    bubble.classList.remove('typing');
    els.messages.scrollTop = els.messages.scrollHeight;
  } catch (err) {
    bubble.classList.remove('typing');
    body.textContent = `Gagal: ${err.message}`;
    setState('idle');
    toast(`Agent error: ${err.message}`, true);
  } finally {
    await loadSessions();
  }
}

function setModel(result) {
  if (!result || !result.glb) return;
  els.viewer.setAttribute('src', result.glb);
  if (result.png) els.viewer.setAttribute('poster', result.png);
  els.stageEmpty.style.display = 'none';
  els.download.href = result.glb;
  els.download.setAttribute('aria-disabled', 'false');
  toast(`Model siap: ${result.glb.split('/').pop()}`);
  loadModels();
}

async function loadModels() {
  try {
    const res = await fetch('/api/models', { cache: 'no-store' });
    const { models } = await res.json();
    els.models.textContent = '';
    for (const model of models.slice(0, 12)) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'model-item';
      item.title = model.name;
      if (model.png) {
        const img = document.createElement('img');
        img.src = model.png;
        img.alt = model.name;
        item.append(img);
      }
      const label = document.createElement('span');
      label.textContent = model.name;
      item.append(label);
      item.addEventListener('click', () => setModel({ glb: model.glb }));
      els.models.append(item);
    }
  } catch {}
}

async function generateModel(event) {
  event.preventDefault();
  const script = els.modelScript.value.trim();
  if (!script) { toast('Pipe masih kosong', true); return; }
  const button = els.modelForm.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'BUILDING…';
  setState('working');
  try {
    const res = await fetch('/api/model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ script, name: els.modelName.value }),
    });
    const result = await res.json();
    if (!result.ok) throw new Error(result.error || 'Gagal membuat model');
    setModel(result);
    setState('done');
  } catch (err) {
    toast(`3D model: ${err.message}`, true);
    setState('idle');
  } finally {
    button.disabled = false;
    button.textContent = 'GENERATE';
  }
}

function toggleWireframe() {
  const model = els.viewer.model;
  if (!model) { toast('Belum ada model', true); return; }
  let on = false;
  model.traverse((object) => {
    if (object.isMesh && object.material) {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        material.wireframe = !material.wireframe;
        material.needsUpdate = true;
        on = material.wireframe;
      }
    }
  });
  els.wire.classList.toggle('on', on);
}

function renderTools(filter = '') {
  const query = filter.trim().toLowerCase();
  const list = toolsCache.filter((tool) => !query || tool.name.toLowerCase().includes(query) || tool.toolset.toLowerCase().includes(query));
  els.toolList.textContent = '';
  for (const tool of list.slice(0, 120)) {
    const row = document.createElement('div');
    row.className = 'tool';
    const name = document.createElement('code');
    name.textContent = tool.name;
    const set = document.createElement('em');
    set.textContent = tool.toolset;
    const desc = document.createElement('p');
    desc.textContent = tool.description;
    row.append(name, set, desc);
    els.toolList.append(row);
  }
}

async function loadTools() {
  try {
    const res = await fetch('/api/tools', { cache: 'no-store' });
    const data = await res.json();
    toolsCache = data.tools || [];
    els.toolCount.textContent = `${toolsCache.length} TOOLS`;
    renderTools(els.toolSearch.value);
  } catch {}
}

async function pollTelemetry() {
  try {
    const res = await fetch('/api/telemetry', { cache: 'no-store' });
    const data = await res.json();
    const meter = (key, pct, label) => {
      const row = document.querySelector(`.meter[data-key="${key}"]`);
      if (!row) return;
      const bar = row.querySelector('.bar i');
      const value = row.querySelector('b');
      if (bar) bar.style.width = `${Math.max(0, Math.min(100, pct || 0))}%`;
      if (value) value.textContent = label;
    };
    meter('cpu', data.cpuPct, `${data.cpuPct}%`);
    meter('mem', data.memPct, `${data.memUsedGB}/${data.memTotalGB}G`);
    meter('disk', data.diskFreeGB ? Math.min(100, 100 - data.diskFreeGB) : 0, data.diskFreeGB != null ? `${data.diskFreeGB}G free` : '—');
    meter('battery', data.battery ?? 0, data.battery != null ? `${data.battery}%` : '—');
    $('uptime').textContent = `${Math.floor(data.uptimeSec / 3600)}h ${Math.floor((data.uptimeSec % 3600) / 60)}m`;
    $('platform').textContent = data.platform;
    $('node').textContent = data.node;
    $('model').textContent = data.model;
    $('voice').textContent = data.voice;
    $('sculta').textContent = data.sculta ? 'sculta v0.4.7' : 'missing';
    els.scultaState.textContent = data.sculta ? 'READY' : 'MISSING';
    els.scultaState.classList.toggle('accent', Boolean(data.sculta));
    els.sideModel.textContent = data.model;
    els.sideModel.title = data.model;
  } catch {
    els.connDot.className = 'dot bad';
    els.connLabel.textContent = 'OFFLINE';
  }
}

function switchTab(name) {
  for (const tab of document.querySelectorAll('.tab')) tab.classList.toggle('active', tab.dataset.tab === name);
  for (const panel of document.querySelectorAll('.panel')) panel.classList.toggle('active', panel.id === `panel-${name}`);
}

function startSprites() {
  drawLogo(els.logo);
  const loop = (t) => {
    drawAvatar(els.avatar, agentState, t);
    drawCubeSprite(els.emptySprite, t);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

els.composer.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = els.input.value.trim();
  if (!text) return;
  els.input.value = '';
  sendMessage(text);
});
els.newSession.addEventListener('click', newSession);
els.modelForm.addEventListener('submit', generateModel);
els.wire.addEventListener('click', toggleWireframe);
els.toolSearch.addEventListener('input', () => renderTools(els.toolSearch.value));
for (const tab of document.querySelectorAll('.tab')) tab.addEventListener('click', () => switchTab(tab.dataset.tab));
els.download.setAttribute('aria-disabled', 'true');

startSprites();
loadSessions().then(() => openSession(''));
loadModels();
loadTools();
pollTelemetry();
setInterval(pollTelemetry, 3000);
setInterval(loadSessions, 15000);
