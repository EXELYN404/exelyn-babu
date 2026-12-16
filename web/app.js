import { drawAvatar, drawLogo, drawCubeSprite } from '/pixel.js';

const $ = (id) => document.getElementById(id);

const state = {
  view: 'chat',
  sessionId: '',
  sessions: [],
  tools: [],
  models: [],
  steps: 0,
  agent: 'idle',
  busy: false,
  filePath: '',
  fileDirty: false,
  cwd: '.',
  controller: null,
  config: null,
};

let toastTimer = 0;
let currentBubble = null;

/* ---------- helpers ---------- */
function token() {
  return localStorage.getItem('exelyn_token') || '';
}

function setToken(value) {
  if (value) localStorage.setItem('exelyn_token', value);
  else localStorage.removeItem('exelyn_token');
}

function toast(message, isError = false) {
  const el = $('toast');
  el.textContent = message;
  el.classList.toggle('error', isError);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3400);
}

function setAgent(next) {
  state.agent = next;
  $('agent-state').dataset.state = next;
  $('agent-state').textContent = next.toUpperCase();
}

function askToken() {
  $('token-modal').classList.remove('hidden');
  $('token-modal-input').focus();
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers['Content-Type'] = 'application/json';
  const t = token();
  if (t) headers['X-Web-Token'] = t;
  const res = await fetch(path, { ...options, headers, cache: 'no-store' });
  if (res.status === 401) { askToken(); throw new Error('token diperlukan'); }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try { detail = (await res.json()).error || detail; } catch {}
    throw new Error(detail);
  }
  return res;
}

async function readSSE(res, onEvent) {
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
      let data;
      try { data = JSON.parse(payload); } catch { data = { raw: payload }; }
      onEvent(event, data);
    }
  }
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderMarkdown(source) {
  const codeBlocks = [];
  let text = escapeHtml(source).replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    codeBlocks.push({ lang, code });
    return `\u0000CODE${codeBlocks.length - 1}\u0000`;
  });
  text = text
    .replace(/^### (.*)$/gm, '<h3>$1</h3>')
    .replace(/^## (.*)$/gm, '<h2>$1</h2>')
    .replace(/^# (.*)$/gm, '<h1>$1</h1>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  const lines = text.split('\n');
  let html = '';
  let inList = false;
  for (const line of lines) {
    const item = line.match(/^\s*[-*] (.*)$/);
    if (item) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${item[1]}</li>`;
      continue;
    }
    if (inList) { html += '</ul>'; inList = false; }
    if (/^\u0000CODE\d+\u0000$/.test(line.trim())) { html += line.trim(); continue; }
    if (line.trim()) html += `<p>${line}</p>`;
  }
  if (inList) html += '</ul>';
  html = html.replace(/\u0000CODE(\d+)\u0000/g, (_, index) => {
    const block = codeBlocks[Number(index)];
    return `<pre><button class="copy" type="button">COPY</button><code>${escapeHtml(block.code)}</code></pre>`;
  });
  return html;
}

function timeLabel(ts) {
  return new Date(Number(ts) || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/* ---------- chat ---------- */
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
  if (role !== 'user') {
    const speak = document.createElement('button');
    speak.type = 'button';
    speak.className = 'speak';
    speak.textContent = '♪';
    speak.title = 'Bacakan (TTS)';
    speak.addEventListener('click', () => speakText(node.textContent.replace('♪', '')));
    meta.append(speak);
  }
  const body = document.createElement('div');
  body.className = 'body';
  if (role === 'user') body.textContent = text;
  else body.innerHTML = renderMarkdown(text);
  node.append(meta, body);
  node.addEventListener('click', (event) => {
    const button = event.target.closest('.copy');
    if (!button) return;
    const code = button.parentElement.querySelector('code');
    navigator.clipboard.writeText(code ? code.textContent : '').then(() => {
      button.textContent = 'COPIED';
      setTimeout(() => { button.textContent = 'COPY'; }, 1200);
    }).catch(() => toast('Clipboard tidak tersedia', true));
  });
  $('messages').append(node);
  $('messages').scrollTop = $('messages').scrollHeight;
  return node;
}

async function speakText(text) {
  const value = String(text || '').trim();
  if (!value) return;
  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: value.slice(0, 1200) }),
    });
    if (!res.ok) throw new Error('TTS tidak tersedia');
    const url = URL.createObjectURL(await res.blob());
    const audio = new Audio(url);
    audio.addEventListener('ended', () => URL.revokeObjectURL(url));
    await audio.play();
  } catch (err) {
    toast(`TTS: ${err.message}`, true);
  }
}

function renderSessions() {
  const list = $('sessions');
  list.textContent = '';
  if (!state.sessions.length) {
    const empty = document.createElement('div');
    empty.className = 'session';
    empty.textContent = 'Belum ada sesi';
    list.append(empty);
    return;
  }
  for (const item of state.sessions) {
    const row = document.createElement('div');
    row.className = `session${item.id === state.sessionId ? ' active' : ''}`;
    row.tabIndex = 0;
    const title = document.createElement('b');
    title.textContent = item.title || 'Sesi';
    const meta = document.createElement('span');
    meta.textContent = `${item.count || 0} pesan · ${new Date(item.updatedAt).toLocaleDateString()}`;
    row.append(title, meta);
    row.addEventListener('click', () => openSession(item.id));
    row.addEventListener('dblclick', async (event) => {
      event.preventDefault();
      const next = window.prompt('Nama sesi', item.title || 'Sesi');
      if (!next) return;
      try {
        await api('/api/sessions', { method: 'PATCH', body: JSON.stringify({ id: item.id, title: next }) });
        await loadSessions();
        if (state.sessionId === item.id) $('view-sub').textContent = next;
      } catch (err) { toast(err.message, true); }
    });
    row.addEventListener('contextmenu', async (event) => {
      event.preventDefault();
      if (!window.confirm(`Hapus sesi "${item.title}"?`)) return;
      try {
        await api(`/api/sessions?id=${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        if (state.sessionId === item.id) state.sessionId = '';
        await loadSessions();
        await openSession('');
      } catch (err) { toast(err.message, true); }
    });
    list.append(row);
  }
}

async function loadSessions() {
  try {
    const res = await api('/api/sessions');
    const data = await res.json();
    state.sessions = data.sessions || [];
    $('conn-dot').className = 'dot ok';
    $('conn-label').textContent = 'CONNECTED';
    $('status-conn').textContent = '● online';
    $('status-conn').className = 'ok';
    renderSessions();
  } catch {
    $('conn-dot').className = 'dot bad';
    $('conn-label').textContent = 'OFFLINE';
    $('status-conn').textContent = '● offline';
    $('status-conn').className = 'bad';
  }
}

async function openSession(id) {
  state.sessionId = id || '';
  try {
    const res = await api(`/api/session?id=${encodeURIComponent(state.sessionId)}`);
    const session = await res.json();
    state.sessionId = session.id === 'default' ? '' : session.id;
    $('view-sub').textContent = session.title || 'Sesi baru';
    $('status-session').textContent = `sesi: ${session.title || 'baru'}`;
    const box = $('messages');
    box.textContent = '';
    if (!session.messages || !session.messages.length) {
      addMessage('agent', 'Sesi siap. Kirim perintah, atau buka **FILES / TERM / 3D** di rail kiri.', Date.now());
      renderSuggestions();
    } else {
      for (const msg of session.messages.slice(-80)) {
        addMessage(msg.role === 'user' ? 'user' : 'agent', String(msg.content || ''), msg.ts);
      }
    }
    renderSessions();
  } catch (err) {
    toast(`Session: ${err.message}`, true);
  }
}

const SUGGESTIONS = [
  'Ringkas struktur repo ini',
  'Cari bug di agent/modern_loop.js',
  'Buat model 3D gear 16 gigi',
  'Jalankan npm test dan laporkan',
];

function renderSuggestions() {
  const box = document.createElement('div');
  box.className = 'suggestions';
  for (const text of SUGGESTIONS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'suggest';
    chip.textContent = text;
    chip.addEventListener('click', () => {
      box.remove();
      sendMessage(text);
    });
    box.append(chip);
  }
  $('messages').append(box);
}

async function newSession() {
  try {
    const res = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ title: 'Sesi baru' }) });
    const created = await res.json();
    await loadSessions();
    await openSession(created.id);
    $('input').focus();
  } catch (err) {
    toast(`Gagal membuat sesi: ${err.message}`, true);
  }
}

function addStep(type, tool, detail) {
  const box = $('steps');
  const row = document.createElement('div');
  row.className = `step${type === 'tool' ? ' tool' : ''}${type === 'done' ? ' done' : ''}`;
  const name = document.createElement('b');
  name.textContent = tool ? `${type} · ${tool}` : type;
  const info = document.createElement('span');
  info.textContent = detail || '';
  row.append(name, info);
  box.append(row);
  while (box.children.length > 80) box.removeChild(box.firstChild);
  state.steps += 1;
  $('step-count').textContent = String(state.steps);
  box.scrollTop = box.scrollHeight;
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
  currentBubble = addMessage('agent', '', Date.now(), true);
  const body = currentBubble.querySelector('.body');
  let answer = '';
  state.busy = true;
  $('stop').classList.remove('hidden');
  setAgent('thinking');
  state.controller = new AbortController();
  try {
    const res = await fetch('/api/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Web-Token': token() },
      body: JSON.stringify({ text, sessionId: state.sessionId }),
      signal: state.controller.signal,
    });
    if (res.status === 401) { askToken(); throw new Error('token diperlukan'); }
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    await readSSE(res, (event, data) => {
      if (event === 'log') {
        const piece = extractText(data.line || '');
        if (piece) {
          answer += (answer ? '\n' : '') + piece;
          body.innerHTML = renderMarkdown(answer);
          setAgent('working');
          $('messages').scrollTop = $('messages').scrollHeight;
        }
      } else if (event === 'activity') {
        addStep(data.type === 'tool' ? 'tool' : data.type, data.tool, data.detail);
      } else if (event === 'stderr') {
        if (/error/i.test(data.line || '')) {
          answer += `\n${data.line}`;
          body.innerHTML = renderMarkdown(answer);
        }
      } else if (event === 'final') {
        if (!data.ok && !answer) {
          answer = data.error || 'Agent gagal menyelesaikan permintaan.';
          body.innerHTML = renderMarkdown(answer);
        }
        addStep(data.ok ? 'done' : 'stop', '', data.ok ? 'selesai' : (data.error || `exit ${data.code}`));
        setAgent(data.ok ? 'done' : 'idle');
      }
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      addStep('stop', '', 'dihentikan');
      setAgent('idle');
    } else {
      answer = answer || `Gagal: ${err.message}`;
      body.innerHTML = renderMarkdown(answer);
      setAgent('idle');
      toast(`Agent: ${err.message}`, true);
    }
  } finally {
    state.busy = false;
    state.controller = null;
    $('stop').classList.add('hidden');
    if (currentBubble) currentBubble.classList.remove('typing');
    currentBubble = null;
    await loadSessions();
  }
}

/* ---------- files ---------- */
async function loadDir(rel) {
  try {
    const res = await api(`/api/files?path=${encodeURIComponent(rel || '.')}`);
    const data = await res.json();
    state.cwd = data.path || '.';
    const tree = $('tree');
    tree.textContent = '';
    if (state.cwd !== '.') {
      const up = document.createElement('div');
      up.className = 'tree-row dir';
      up.innerHTML = '<i>↰</i> ..';
      up.addEventListener('click', () => loadDir(state.cwd.split('/').slice(0, -1).join('/') || '.'));
      tree.append(up);
    }
    for (const entry of data.entries) {
      const row = document.createElement('div');
      row.className = `tree-row ${entry.type === 'dir' ? 'dir' : 'file'}${entry.path === state.filePath ? ' active' : ''}`;
      row.innerHTML = `<i>${entry.type === 'dir' ? '▸' : '·'}</i> ${escapeHtml(entry.name)}`;
      row.addEventListener('click', () => {
        if (entry.type === 'dir') loadDir(entry.path);
        else openFile(entry.path);
      });
      tree.append(row);
    }
    const crumbs = $('crumbs');
    crumbs.textContent = '';
    const root = document.createElement('button');
    root.type = 'button';
    root.textContent = 'workspace';
    root.addEventListener('click', () => loadDir('.'));
    crumbs.append(root);
    for (const part of state.cwd.split('/').filter(Boolean)) {
      const sep = document.createElement('span');
      sep.textContent = '/';
      crumbs.append(sep);
      const seg = document.createElement('button');
      seg.type = 'button';
      seg.textContent = part;
      seg.addEventListener('click', () => loadDir(state.cwd.split('/').slice(0, state.cwd.split('/').indexOf(part) + 1).join('/')));
      crumbs.append(seg);
    }
  } catch (err) {
    toast(`Files: ${err.message}`, true);
  }
}

async function openFile(filePath) {
  try {
    const res = await api(`/api/file?path=${encodeURIComponent(filePath)}`);
    const data = await res.json();
    state.filePath = data.path;
    $('file-path').textContent = data.path;
    $('file-meta').textContent = `${(data.size / 1024).toFixed(1)} KB · ${data.content.split('\n').length} baris`;
    $('file-editor').value = data.content;
    $('file-save').disabled = false;
    state.fileDirty = false;
    switchView('files');
    await loadDir(data.path.split('/').slice(0, -1).join('/') || '.');
  } catch (err) {
    toast(`File: ${err.message}`, true);
  }
}

async function saveFile() {
  if (!state.filePath) return;
  try {
    await api('/api/file', { method: 'POST', body: JSON.stringify({ path: state.filePath, content: $('file-editor').value }) });
    state.fileDirty = false;
    toast(`Tersimpan: ${state.filePath}`);
  } catch (err) {
    toast(`Simpan gagal: ${err.message}`, true);
  }
}

/* ---------- terminal ---------- */
const TERM_QUICK = [
  ['git status', 'git status --short'],
  ['npm test', 'npm test'],
  ['node --version', 'node --version'],
  ['ls', 'ls -la'],
  ['build', 'npm run build'],
];

function termWrite(text, cls = '') {
  const line = document.createElement('div');
  if (cls) line.className = cls;
  line.textContent = text;
  $('term-out').append(line);
  $('term-out').scrollTop = $('term-out').scrollHeight;
}

async function runCommand(command) {
  termWrite(`$ ${command}`, 'cmd');
  setAgent('working');
  try {
    const res = await fetch('/api/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Web-Token': token() },
      body: JSON.stringify({ command, cwd: '.' }),
    });
    if (res.status === 401) { askToken(); throw new Error('token diperlukan'); }
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    await readSSE(res, (event, data) => {
      if (event === 'chunk') termWrite(data.text, data.stream === 'stderr' ? 'err' : '');
      if (event === 'exit') termWrite(`exit ${data.code}`, data.code === 0 ? 'ok' : 'err');
    });
    setAgent('idle');
  } catch (err) {
    termWrite(`error: ${err.message}`, 'err');
    setAgent('idle');
  }
}

/* ---------- 3d ---------- */
function setModel(result) {
  if (!result || !result.glb) return;
  $('viewer').setAttribute('src', result.glb);
  if (result.png) $('viewer').setAttribute('poster', result.png);
  $('stage-empty').style.display = 'none';
  $('download').href = result.glb;
  $('download').setAttribute('aria-disabled', 'false');
  toast(`Model siap: ${result.glb.split('/').pop()}`);
  loadModels();
}

async function loadModels() {
  try {
    const res = await api('/api/models');
    const data = await res.json();
    state.models = data.models || [];
    const gallery = $('gallery');
    const side = $('models-list');
    gallery.textContent = '';
    side.textContent = '';
    for (const model of state.models.slice(0, 24)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      if (model.png) {
        const img = document.createElement('img');
        img.src = model.png;
        img.alt = model.name;
        chip.append(img);
      }
      const label = document.createElement('span');
      label.textContent = model.name;
      chip.append(label);
      chip.addEventListener('click', () => setModel({ glb: model.glb }));
      gallery.append(chip);

      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'model-row';
      row.innerHTML = `<span>${escapeHtml(model.name)}</span>`;
      row.addEventListener('click', () => { setModel({ glb: model.glb }); switchView('model'); });
      side.append(row);
    }
  } catch {}
}

async function generateModel(event) {
  event.preventDefault();
  const script = $('model-script').value.trim();
  if (!script) { toast('Pipe masih kosong', true); return; }
  const button = $('model-form').querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'BUILDING…';
  setAgent('working');
  try {
    const res = await api('/api/model', { method: 'POST', body: JSON.stringify({ script, name: $('model-name').value }) });
    const result = await res.json();
    if (!result.ok) throw new Error(result.error || 'Gagal membuat model');
    setModel(result);
    setAgent('done');
    addStep('done', '', `model ${result.name}`);
  } catch (err) {
    toast(`3D: ${err.message}`, true);
    setAgent('idle');
  } finally {
    button.disabled = false;
    button.textContent = 'GENERATE';
  }
}

function toggleWireframe() {
  const model = $('viewer').model;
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
  $('wire').classList.toggle('on', on);
}

/* ---------- tools / config / telemetry ---------- */
function renderTools(filter = '') {
  const query = filter.trim().toLowerCase();
  const list = state.tools.filter((tool) => !query || tool.name.toLowerCase().includes(query) || tool.toolset.toLowerCase().includes(query));
  const box = $('tool-list');
  box.textContent = '';
  for (const tool of list.slice(0, 150)) {
    const row = document.createElement('div');
    row.className = 'tool';
    row.innerHTML = `<code>${escapeHtml(tool.name)}</code><em>${escapeHtml(tool.toolset)}</em><p>${escapeHtml(tool.description)}</p>`;
    box.append(row);
  }
}

async function loadTools() {
  try {
    const res = await api('/api/tools');
    const data = await res.json();
    state.tools = data.tools || [];
    $('tool-total').textContent = String(state.tools.length);
    renderTools($('tool-search').value);
  } catch {}
}

async function loadConfig() {
  try {
    const res = await api('/api/config');
    const data = await res.json();
    state.config = data;
    $('settings-version').textContent = `v${data.version}`;
    $('set-platform').textContent = data.platform;
    $('set-node').textContent = data.node;
    $('set-model').textContent = data.model;
    $('set-voice').textContent = data.voice;
    $('set-sculta').textContent = data.sculta ? 'sculta v0.4.7' : 'missing';
    $('sculta-state').textContent = data.sculta ? 'READY' : 'MISSING';
    $('sculta-state').classList.toggle('accent', Boolean(data.sculta));
    const active = (data.providers || []).filter((p) => p.set);
    $('provider-count').textContent = `${active.length} AKTIF`;
    $('status-provider').textContent = `provider: ${active.length}`;
    $('status-model').textContent = `model: ${data.model}`;
    $('status-version').textContent = `v${data.version}`;
    $('side-model-name').textContent = data.model;
    const box = $('providers');
    box.textContent = '';
    for (const provider of data.providers || []) {
      const row = document.createElement('div');
      row.className = `provider${provider.set ? ' on' : ''}`;
      row.textContent = `${provider.set ? '●' : '○'} ${provider.key.replace('_API_KEY', '')}`;
      box.append(row);
    }
    if (!active.length) {
      const warn = document.createElement('div');
      warn.className = 'provider';
      warn.textContent = '⚠ tidak ada provider aktif — isi .env';
      box.append(warn);
    }
  } catch (err) {
    toast(`Config: ${err.message}`, true);
  }
}

async function pollTelemetry() {
  try {
    const res = await api('/api/telemetry');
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
    meter('disk', data.diskFreeGB ? Math.min(100, 100 - data.diskFreeGB) : 0, data.diskFreeGB != null ? `${data.diskFreeGB}G` : '—');
    meter('battery', data.battery ?? 0, data.battery != null ? `${data.battery}%` : '—');
    $('uptime').textContent = `${Math.floor(data.uptimeSec / 3600)}h ${Math.floor((data.uptimeSec % 3600) / 60)}m`;
  } catch {}
}

/* ---------- views ---------- */
const VIEWS = {
  chat: { name: 'CHAT', side: 'side-chat' },
  files: { name: 'FILES', side: 'side-files' },
  terminal: { name: 'TERMINAL', side: 'side-terminal' },
  model: { name: '3D MODEL', side: 'side-model' },
  settings: { name: 'SETTINGS', side: 'side-settings' },
};

function switchView(name) {
  state.view = name;
  for (const button of document.querySelectorAll('.rail-btn')) button.classList.toggle('active', button.dataset.view === name);
  for (const view of document.querySelectorAll('.view')) view.classList.toggle('active', view.id === `view-${name}`);
  for (const body of document.querySelectorAll('.side-body')) body.classList.toggle('hidden', body.id !== VIEWS[name].side);
  $('view-name').textContent = VIEWS[name].name;
  if (name === 'files' && !$('tree').children.length) loadDir('.');
  if (name === 'settings') loadConfig();
  if (name === 'model') loadModels();
}

function startClock() {
  const tick = () => { $('status-clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
  tick();
  setInterval(tick, 15000);
}

function startSprites() {
  drawLogo($('logo'));
  const loop = (t) => {
    drawAvatar($('avatar'), state.agent, t);
    drawCubeSprite($('empty-sprite'), t);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/* ---------- events ---------- */
$('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('input').value.trim();
  if (!text || state.busy) return;
  $('input').value = '';
  sendMessage(text);
});
$('stop').addEventListener('click', () => { if (state.controller) state.controller.abort(); });
$('new-session').addEventListener('click', newSession);
$('model-form').addEventListener('submit', generateModel);
$('wire').addEventListener('click', toggleWireframe);
$('file-save').addEventListener('click', saveFile);
$('file-editor').addEventListener('input', () => { state.fileDirty = true; });
$('file-editor').addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 's') { event.preventDefault(); saveFile(); }
});
$('term-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const command = $('term-input').value.trim();
  if (!command) return;
  $('term-input').value = '';
  runCommand(command);
});
$('term-clear').addEventListener('click', () => { $('term-out').textContent = ''; });
$('tool-search').addEventListener('input', () => renderTools($('tool-search').value));
$('activity-toggle').addEventListener('click', () => {
  const box = $('activity');
  const hidden = box.classList.toggle('hidden');
  $('activity-toggle').setAttribute('aria-pressed', String(!hidden));
});
$('token-save').addEventListener('click', () => {
  setToken($('token-input').value.trim());
  toast('Token disimpan');
});
$('token-modal-save').addEventListener('click', () => {
  setToken($('token-modal-input').value.trim());
  $('token-modal').classList.add('hidden');
  toast('Token disimpan, coba lagi');
});
$('token-modal-cancel').addEventListener('click', () => $('token-modal').classList.add('hidden'));
$('tts-play').addEventListener('click', () => speakText($('tts-text').value));
for (const button of document.querySelectorAll('.rail-btn')) button.addEventListener('click', () => switchView(button.dataset.view));
for (const [label, command] of TERM_QUICK) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'quick-row';
  row.textContent = label;
  row.addEventListener('click', () => { switchView('terminal'); $('term-input').value = command; $('term-input').focus(); });
  $('quick').append(row);
}

$('token-input').value = token();
$('download').setAttribute('aria-disabled', 'true');
startClock();
startSprites();
loadConfig();
loadSessions().then(() => openSession(''));
loadModels();
loadTools();
pollTelemetry();
setInterval(pollTelemetry, 3000);
setInterval(loadSessions, 20000);
