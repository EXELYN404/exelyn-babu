import { drawAvatar, drawLogo, drawCubeSprite } from '/pixel.js';

const $ = (id) => document.getElementById(id);
const els = {
  clock: $('clock'),
  state: $('agent-state'),
  scultaState: $('sculta-state'),
  messages: $('messages'),
  composer: $('composer'),
  input: $('input'),
  viewer: $('viewer'),
  stageEmpty: $('stage-empty'),
  wire: $('wire'),
  download: $('download'),
  scultaForm: $('sculta-form'),
  scultaScript: $('sculta-script'),
  scultaName: $('sculta-name'),
  models: $('models'),
  avatar: $('avatar'),
  logo: $('logo'),
  emptySprite: $('empty-sprite'),
  toast: $('toast'),
  sessionId: $('session-id'),
};

let agentState = 'idle';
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
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 3600);
}

function timeLabel(ts) {
  const d = new Date(Number(ts) || Date.now());
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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
  const body = document.createElement('div');
  body.className = 'body';
  body.textContent = text;
  meta.append(who, stamp);
  if (role !== 'user') {
    const speak = document.createElement('button');
    speak.type = 'button';
    speak.className = 'speak';
    speak.textContent = '♪';
    speak.title = 'Bacakan (TTS)';
    speak.addEventListener('click', async () => {
      const text = body.textContent.trim();
      if (!text) return;
      try {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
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

function renderSession(session) {
  els.messages.textContent = '';
  els.sessionId.textContent = session.id || 'MEMORY';
  const messages = Array.isArray(session.messages) ? session.messages : [];
  if (!messages.length) {
    addMessage('agent', 'Sesi siap. Kirim perintah, atau generate model 3D lewat panel SCULTA 3D.', Date.now());
    return;
  }
  for (const msg of messages.slice(-40)) {
    addMessage(msg.role === 'user' ? 'user' : 'agent', String(msg.content || ''), msg.ts);
  }
}

async function loadSession() {
  try {
    const res = await fetch('/api/session', { cache: 'no-store' });
    renderSession(await res.json());
  } catch (err) {
    toast(`Session error: ${err.message}`, true);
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
      body: JSON.stringify({ text }),
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let done = false;
    while (!done) {
      const { value, done: finished } = await reader.read();
      done = finished;
      if (value) buffer += decoder.decode(value, { stream: true });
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
          body.textContent += `\n${JSON.parse(payload).line || ''}`;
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

async function generateSculta(event) {
  event.preventDefault();
  const script = els.scultaScript.value.trim();
  if (!script) { toast('Sculta-Pipe masih kosong', true); return; }
  const button = els.scultaForm.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'BUILDING…';
  setState('working');
  try {
    const res = await fetch('/api/sculta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ script, name: els.scultaName.value }),
    });
    const result = await res.json();
    if (!result.ok) throw new Error(result.error || 'Sculta gagal');
    setModel(result);
    setState('done');
  } catch (err) {
    toast(`Sculta: ${err.message}`, true);
    setState('idle');
  } finally {
    button.disabled = false;
    button.textContent = 'GENERATE';
  }
}

function toggleWireframe() {
  const model = els.viewer.model;
  if (!model) { toast('Belum ada model untuk wireframe', true); return; }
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

async function pollTelemetry() {
  try {
    const res = await fetch('/api/telemetry', { cache: 'no-store' });
    const data = await res.json();
    const setMeter = (key, pct, label) => {
      const meter = document.querySelector(`.meter[data-key="${key}"]`);
      if (!meter) return;
      const bar = meter.querySelector('.bar i');
      const value = meter.querySelector('b');
      if (bar) bar.style.width = `${Math.max(0, Math.min(100, pct || 0))}%`;
      if (value) value.textContent = label;
    };
    setMeter('cpu', data.cpuPct, `${data.cpuPct}%`);
    setMeter('mem', data.memPct, `${data.memUsedGB}/${data.memTotalGB}G`);
    setMeter('disk', data.diskFreeGB ? Math.min(100, 100 - data.diskFreeGB) : 0, data.diskFreeGB != null ? `${data.diskFreeGB}G free` : '—');
    setMeter('battery', data.battery ?? 0, data.battery != null ? `${data.battery}%` : '—');
    $('uptime').textContent = `${Math.floor(data.uptimeSec / 3600)}h ${Math.floor((data.uptimeSec % 3600) / 60)}m`;
    $('platform').textContent = data.platform;
    $('node').textContent = data.node;
    $('model').textContent = data.model;
    $('voice').textContent = data.voice;
    $('sculta').textContent = data.sculta ? 'v0.4.7 ready' : 'missing';
    els.scultaState.textContent = data.sculta ? 'SCULTA · READY' : 'SCULTA · MISSING';
    els.scultaState.classList.toggle('ok', Boolean(data.sculta));
  } catch {}
}

function startClock() {
  const tick = () => {
    els.clock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };
  tick();
  setInterval(tick, 15000);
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

function startEvents() {
  try {
    const source = new EventSource('/api/events');
    source.addEventListener('session', () => loadSession());
    source.addEventListener('sculta', (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.ok) setModel(data);
      } catch {}
    });
  } catch {}
}

els.composer.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = els.input.value.trim();
  if (!text) return;
  els.input.value = '';
  sendMessage(text);
});

els.scultaForm.addEventListener('submit', generateSculta);
els.wire.addEventListener('click', toggleWireframe);
els.download.setAttribute('aria-disabled', 'true');

startClock();
startSprites();
startEvents();
loadSession();
loadModels();
pollTelemetry();
setInterval(pollTelemetry, 2500);
