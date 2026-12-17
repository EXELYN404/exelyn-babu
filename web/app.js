import { drawCubeSprite } from '/pixel.js';
import { drawAxo, pulseAxo, setAxoGaze, setAxoHover, setAxoTyping } from '/axo.js';
import { codeBlock, renderMarkdown } from '/markdown.js';
import { iconSvg, paintIcons } from '/icons.js';
import { isModelIntent } from '/model_intent.js';
import { createModelLive } from '/model_live.js';

const $ = (id) => document.getElementById(id);

const state = {
  sessionId: '',
  sessions: [],
  tools: [],
  models: [],
  agent: 'idle',
  busy: false,
  artifact: '',
  filePath: '',
  cwd: '.',
  controller: null,
  config: null,
  tool3d: false,
};

let toastTimer = 0;

/* ---------- core helpers ---------- */
function token() { return localStorage.getItem('exelyn_token') || ''; }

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

const MASCOT_LINES = ['Ready!', 'Halo!', 'Siap!', 'Let us build!', 'Mantap!'];

function mascotSay(text) {
  const bubble = $('mascot-bubble');
  if (!bubble) return;
  bubble.textContent = text;
  bubble.classList.add('show');
  clearTimeout(mascotSay.timer);
  mascotSay.timer = setTimeout(() => bubble.classList.remove('show'), 1500);
}

function setAgent(next) {
  state.agent = next;
  if (next === 'done') mascotSay('Selesai!');
  $('state-pill').dataset.state = next;
  $('state-pill').textContent = next.toUpperCase();
  const head = $('m-sub');
  if (head) head.textContent = `EXELYN · ${next.toUpperCase()}`;
}

function askToken() {
  $('token-modal').classList.remove('hidden');
  $('token-modal-input').focus();
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers['Content-Type'] = 'application/json';
  if (token()) headers['X-Web-Token'] = token();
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

function timeLabel(ts) {
  return new Date(Number(ts) || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/* ---------- sidebar ---------- */
function renderSessions() {
  const list = $('sessions');
  list.textContent = '';
  if (!state.sessions.length) {
    const empty = document.createElement('div');
    empty.className = 'session';
    empty.innerHTML = '<b>Belum ada sesi</b><span>mulai percakapan baru</span>';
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
    row.addEventListener('dblclick', async () => {
      const next = window.prompt('Nama sesi', item.title || 'Sesi');
      if (!next) return;
      try {
        await api('/api/sessions', { method: 'PATCH', body: JSON.stringify({ id: item.id, title: next }) });
        await loadSessions();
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
    $('conn-text').textContent = 'Online';
    renderSessions();
  } catch {
    $('conn-dot').className = 'dot bad';
    $('conn-text').textContent = 'Offline';
  }
}

/* ---------- chat ---------- */
function addMessage(role, text, ts, typing = false) {
  const node = document.createElement('div');
  node.className = `msg ${role === 'user' ? 'user' : 'agent'}${typing ? ' typing' : ''}`;
  const who = document.createElement('div');
  who.className = 'who';
  who.innerHTML = `<b>${role === 'user' ? 'YOU' : 'EXELYN'}</b><time>${timeLabel(ts)}</time>`;
  if (role !== 'user') {
    const speak = document.createElement('button');
    speak.type = 'button';
    speak.className = 'chip';
    speak.style.padding = '1px 6px';
    speak.innerHTML = iconSvg('sound');
    speak.title = 'Bacakan (TTS)';
    speak.addEventListener('click', () => speakText(node.querySelector('.body').textContent));
    who.append(speak);
  }
  const body = document.createElement('div');
  body.className = 'body';
  if (role === 'user') body.textContent = text;
  else body.innerHTML = renderMarkdown(text);
  node.append(who, body);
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
  $('hero').classList.add('hidden');
  dockMascot(true);
  scrollDown();
  return node;
}

function syncComposerHeight() {
  const wrap = document.querySelector('.composer-wrap');
  const height = wrap ? Math.round(wrap.getBoundingClientRect().height) : 150;
  document.documentElement.style.setProperty('--composer-h', `${height}px`);
}

function dockMascot(docked) {
  const wrap = $('mascot-wrap');
  const dock = $('mascot-dock');
  const chat = document.querySelector('.chat');
  if (!wrap || !dock || !chat) return;
  if (docked) {
    if (wrap.parentElement !== dock) dock.append(wrap);
    wrap.classList.add('docked');
    chat.classList.add('mascot-docked');
    syncComposerHeight();
  } else {
    const hero = $('hero');
    if (hero && wrap.parentElement !== hero) hero.prepend(wrap);
    wrap.classList.remove('docked');
    chat.classList.remove('mascot-docked');
  }
}

function scrollDown() {
  const stream = $('stream');
  stream.scrollTop = stream.scrollHeight;
}

// Late content (model cards, images, wrapped code) grows the thread after
// scrollDown() ran, which would leave the newest message under the mascot dock.
function stickToBottom() {
  const stream = $('stream');
  const messages = $('messages');
  if (!stream || !messages || typeof window.ResizeObserver === 'undefined') return;
  const observer = new window.ResizeObserver(() => {
    const gap = stream.scrollHeight - stream.scrollTop - stream.clientHeight;
    if (gap < 120) stream.scrollTop = stream.scrollHeight;
  });
  observer.observe(messages);
  window.addEventListener('resize', () => scrollDown());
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

async function openSession(id) {
  state.sessionId = id || '';
  try {
    const res = await api(`/api/session?id=${encodeURIComponent(state.sessionId)}`);
    const session = await res.json();
    state.sessionId = session.id === 'default' ? '' : session.id;
    $('chat-title').textContent = session.title || 'New session';
    const mobileTitle = $('m-title');
    if (mobileTitle) mobileTitle.textContent = session.title || 'New session';
    $('chat-sub').textContent = 'EXELYN · local workspace';
    $('messages').textContent = '';
    const messages = session.messages || [];
    if (!messages.length) {
      $('hero').classList.remove('hidden');
      dockMascot(false);
    } else {
      $('hero').classList.add('hidden');
      dockMascot(true);
      for (const msg of messages.slice(-80)) {
        addMessage(msg.role === 'user' ? 'user' : 'agent', String(msg.content || ''), msg.ts);
      }
    }
    renderSessions();
    scrollDown();
    setDrawer(false);
  } catch (err) {
    toast(`Session: ${err.message}`, true);
  }
}

async function newSession() {
  try {
    const res = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ title: 'New session' }) });
    const created = await res.json();
    await loadSessions();
    await openSession(created.id);
    $('input').focus();
  } catch (err) {
    toast(`Gagal membuat sesi: ${err.message}`, true);
  }
}

function ensureThink(bubble) {
  let think = bubble.querySelector('details.think');
  if (think) return think;
  think = document.createElement('details');
  think.className = 'think';
  think.open = false;
  think.innerHTML = '<summary><span class="spin"></span><b>Thinking</b><span class="think-state">berpikir</span></summary><div class="think-body"></div>';
  bubble.querySelector('.body').before(think);
  return think;
}

function setThink(bubble, text, done) {
  const think = ensureThink(bubble);
  const body = think.querySelector('.think-body');
  if (text && body.textContent !== text) body.textContent = text;
  think.querySelector('.think-state').textContent = done ? 'selesai' : 'berpikir';
  think.classList.toggle('done', Boolean(done));
}

function ensureSteps(bubble) {
  let box = bubble.querySelector('.steps');
  if (box) return box;
  box = document.createElement('div');
  box.className = 'steps';
  bubble.querySelector('.body').before(box);
  return box;
}

function stepStatus(bubble, text) {
  if (!text) return;
  const box = ensureSteps(bubble);
  const last = box.querySelector('.step-status:last-child');
  if (last && last.dataset.text === text) return;
  const row = document.createElement('div');
  row.className = 'step-status';
  row.dataset.text = text;
  row.innerHTML = `<i></i><span>${escapeHtml(text)}</span>`;
  box.append(row);
}

function summarizeArgs(raw) {
  if (!raw) return '';
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const pick = value.path || value.command || value.query || value.file || value.url || value.name;
    if (typeof pick === 'string') return pick.length > 90 ? `${pick.slice(0, 88)}…` : pick;
  } catch {}
  return '';
}

function prettyJson(raw) {
  try {
    return JSON.stringify(typeof raw === 'string' ? JSON.parse(raw) : raw, null, 2);
  } catch {
    return String(raw || '');
  }
}

function resultLang(text) {
  const trimmed = text.trim();
  if (/^(\{|\[)/.test(trimmed)) return 'json';
  if (/^(diff --git|@@ |--- |\+\+\+ )/m.test(trimmed)) return 'diff';
  if (/^(def |class |import |from )/m.test(trimmed)) return 'py';
  if (/^(const |let |function |import |export |class )/m.test(trimmed)) return 'js';
  return '';
}

function toolCard(bubble, data) {
  const cards = bubble.__tools || (bubble.__tools = new Map());
  if (data.id && cards.has(data.id)) return cards.get(data.id);
  const card = document.createElement('details');
  card.className = 'tool-call running';
  card.innerHTML = `<summary><span class="t-ico"></span><b>${escapeHtml(data.tool || 'tool')}</b><code>${escapeHtml(summarizeArgs(data.args))}</code><span class="t-state">jalan</span></summary><div class="t-body"><div class="t-out"></div></div>`;
  if (data.args) {
    const argsBox = document.createElement('div');
    argsBox.className = 't-args';
    argsBox.innerHTML = codeBlock(prettyJson(data.args), 'json');
    card.querySelector('.t-body').prepend(argsBox);
  }
  ensureSteps(bubble).append(card);
  if (data.id) cards.set(data.id, card);
  return card;
}

function finishTool(bubble, data) {
  const card = toolCard(bubble, data);
  card.classList.remove('running');
  const failed = data.ok === false;
  card.classList.add(failed ? 'err' : 'ok');
  card.querySelector('.t-state').textContent = failed ? 'gagal' : 'ok';
  const text = String(data.result || '').trim();
  const clipped = text.length > 6000 ? `${text.slice(0, 6000)}\n… (dipotong)` : text;
  const out = card.querySelector('.t-out');
  out.innerHTML = clipped ? codeBlock(clipped, resultLang(clipped)) : '<p class="t-empty">tanpa output</p>';
  return card;
}

const SCRATCHPAD = /thinking process|analy[sz]e user input|identify the relevant tool|let me (think|analy[sz]e)|i need to (call|use|check)|the user (says|is asking)/i;

const ANSWER_TYPES = new Set(['token', 'message', 'assistant', 'assistant_message', 'text', 'answer']);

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

function answerTextFrom(line) {
  try {
    const data = JSON.parse(line);
    if (!data || !ANSWER_TYPES.has(data.type)) return '';
    const pick = data.text || data.message || data.content;
    return typeof pick === 'string' ? pick : '';
  } catch {
    return '';
  }
}

function scheduleRender(bubble, answer) {
  if (bubble.__raf) return;
  bubble.__raf = requestAnimationFrame(() => {
    bubble.__raf = 0;
    bubble.__text = answer;
    bubble.querySelector('.body').innerHTML = renderMarkdown(answer);
    scrollDown();
  });
}

function finishTurn(bubble, ok, message) {
  let foot = bubble.querySelector('.turn-foot');
  if (!foot) {
    foot = document.createElement('div');
    foot.className = 'turn-foot';
    bubble.append(foot);
  }
  const seconds = ((Date.now() - (bubble.__started || Date.now())) / 1000).toFixed(1);
  foot.classList.toggle('err', !ok);
  foot.innerHTML = ok
    ? `<span class="tf-dot ok"></span>selesai · ${seconds}s`
    : `<span class="tf-dot err"></span>${escapeHtml(message || 'gagal')}`;
  bubble.classList.remove('typing');
}

async function sendMessage(text) {
  modelLive.resetTurn();
  const userNode = addMessage('user', text, Date.now());
  const bubble = addMessage('agent', '', Date.now(), true);
  bubble.__started = Date.now();
  const body = bubble.querySelector('.body');
  let answer = '';
  let thinking = '';
  let sawTool = false;
  state.busy = true;
  $('stop').classList.remove('hidden');
  const sendBtn = $('send');
  if (sendBtn) sendBtn.disabled = true;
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
        const piece = answerTextFrom(data.line || '');
        if (!piece) return;
        answer += piece;
        setThink(bubble, answer, false);
        if (!sawTool) setAgent('working');
        return;
      }
      if (event === 'sculta:pipeline') {
        modelLive.applyPipelineStage(data);
        return;
      }
      if (event === 'sculta:build_step') {
        modelLive.applyBuildStep(data);
        return;
      }
      if (event === 'sculta:complete') {
        modelLive.finishBuild(data);
        return;
      }
      if (event === 'sculta:failed') {
        modelLive.failBuild(data);
        return;
      }
      if (event === 'activity') {
        const type = data.type;
        if (type === 'thinking') {
          if (data.kind === 'reasoning') {
            thinking = data.text || thinking;
            setThink(bubble, thinking, false);
          } else if (data.text) {
            if (SCRATCHPAD.test(data.text)) setThink(bubble, data.text, false);
            else stepStatus(bubble, String(data.text).split('\n')[0].replace(/\s+/g, ' ').slice(0, 110));
          }
          return;
        }
        if (type === 'tool_start') {
          sawTool = true;
          setAgent('working');
          toolCard(bubble, data);
          if (data.tool === 'sculta_model') {
            if (!modelLive.isActive()) modelLive.beginDraft(text);
            else openArtifact('model');
          } else if (!$('artifact').classList.contains('open')) openArtifact('terminal');
          return;
        }
        if (type === 'tool_result') {
          finishTool(bubble, data);
          if (data.tool === 'sculta_model' && !modelLive.sawComplete() && data.result) {
            try {
              const parsed = JSON.parse(data.result);
              if (parsed && (parsed.glb || (parsed.files && parsed.files.glb))) modelLive.finishBuild(parsed);
            } catch {}
          }
          return;
        }
        if (type === 'plan' && data.detail) {
          stepStatus(bubble, data.detail);
          return;
        }
        if (type === 'final' || type === 'runtime_final') {
          if (thinking) setThink(bubble, thinking, true);
        }
        return;
      }
      if (event === 'stderr') {
        if (/error|traceback|exception/i.test(data.line || '')) {
          stepStatus(bubble, String(data.line).slice(0, 240));
        }
        return;
      }
      if (event === 'final') {
        if (data.ok && typeof data.text === 'string' && data.text.trim()) {
          answer = data.text;
          scheduleRender(bubble, answer);
          setThink(bubble, answer, true);
        }
        if (data.ok && !answer.trim()) {
          const steps = bubble.querySelectorAll('details.tool-call').length;
          body.innerHTML = `<p class="turn-note">Selesai tanpa ringkasan teks · ${steps} langkah tool di atas.</p>`;
        }
        if (!data.ok) {
          if (data.code === 'missing_api_key') modelLive.cancelDraft();
          const message = data.error || `exit ${data.code || 1}`;
          if (!answer) {
            body.innerHTML = `<div class="turn-error"><b>Agent gagal</b><p>${escapeHtml(message)}</p></div>`;
          } else {
            body.insertAdjacentHTML('beforeend', `<div class="turn-error small"><b>Berhenti</b><p>${escapeHtml(message)}</p></div>`);
          }
        }
        finishTurn(bubble, Boolean(data.ok), data.error);
        if (modelLive.sawComplete() && modelLive.current()) modelLive.appendModelCard(body, modelLive.current());
        setAgent(data.ok ? 'done' : 'idle');
      }
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      finishTurn(bubble, false, 'dibatalkan');
      setAgent('idle');
    } else {
      body.innerHTML = renderMarkdown(answer || `Gagal: ${err.message}`);
      finishTurn(bubble, false, err.message);
      setAgent('idle');
      toast(`Agent: ${err.message}`, true);
    }
  } finally {
    state.busy = false;
    state.controller = null;
    $('stop').classList.add('hidden');
    if (sendBtn) sendBtn.disabled = false;
    bubble.classList.remove('typing');
    scrollDown();
    userNode.classList.add('sent');
  }
}

/* ---------- mobile layout ---------- */
function setDrawer(open) {
  $('shell').classList.toggle('drawer-open', Boolean(open));
  const menu = $('m-menu');
  if (menu) menu.setAttribute('aria-expanded', String(Boolean(open)));
}

function syncMobile() {
  const workspace = $('artifact').classList.contains('open');
  for (const button of document.querySelectorAll('[data-m-tab]')) {
    const active = (button.dataset.mTab === 'workspace') === workspace;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  }
}

function initMobile() {
  const menu = $('m-menu');
  if (menu) menu.addEventListener('click', () => setDrawer(!$('shell').classList.contains('drawer-open')));
  const scrim = $('m-scrim');
  if (scrim) scrim.addEventListener('click', () => setDrawer(false));
  const fresh = $('m-new');
  if (fresh) fresh.addEventListener('click', newSession);
  const close = $('m-side-close');
  if (close) close.addEventListener('click', () => setDrawer(false));
  const compact = window.matchMedia('(max-width: 900px)');
  const phrase = () => {
    $('input').placeholder = compact.matches
      ? 'Ask anything…'
      : 'Ask EXELYN to build, debug, or model something…';
  };
  phrase();
  compact.addEventListener('change', phrase);
  for (const button of document.querySelectorAll('[data-m-tab]')) {
    button.addEventListener('click', () => {
      if (button.dataset.mTab === 'workspace') openArtifact(state.lastArt || 'model');
      else closeArtifact();
      syncMobile();
    });
  }
  window.addEventListener('keydown', (event) => { if (event.key === 'Escape') setDrawer(false); });
  syncMobile();
}

/* ---------- artifact ---------- */
function layoutToggles() {
  const collapsed = $('shell').classList.contains('collapsed');
  const splitOpen = $('artifact').classList.contains('open');
  const sideToggle = $('sidebar-toggle');
  const splitToggle = $('split-toggle');
  if (!sideToggle || !splitToggle) return;
  if (collapsed) $('main-tools-left').append(sideToggle);
  else $('side-tools').append(sideToggle);
  splitToggle.classList.toggle('hidden', splitOpen);
  sideToggle.innerHTML = `<span class="ico">${iconSvg(collapsed ? 'panelLeftOpen' : 'panelLeftClose')}</span>`;
  sideToggle.classList.toggle('on', !collapsed);
  sideToggle.setAttribute('aria-pressed', String(!collapsed));
}

function syncSplit() {
  const open = $('artifact').classList.contains('open');
  const toggle = $('split-toggle');
  if (toggle) {
    toggle.classList.toggle('on', open);
    toggle.setAttribute('aria-pressed', String(open));
  }
  $('shell').classList.toggle('split', open);
  layoutToggles();
  syncMobile();
}

function initSplitDrag() {
  const handle = $('split-handle');
  const shell = $('shell');
  let dragging = false;
  const move = (event) => {
    if (!dragging) return;
    const rect = shell.getBoundingClientRect();
    const percent = ((rect.right - event.clientX) / rect.width) * 100;
    shell.style.setProperty('--split', `${Math.max(28, Math.min(62, percent))}%`);
  };
  const stop = () => {
    dragging = false;
    handle.classList.remove('dragging');
    document.body.style.cursor = '';
  };
  handle.addEventListener('pointerdown', (event) => {
    if (!$('artifact').classList.contains('open')) return;
    dragging = true;
    handle.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', stop);
  handle.addEventListener('pointercancel', stop);
}

function toggleSplit() {
  if ($('artifact').classList.contains('open')) closeArtifact();
  else openArtifact(state.artifact || 'model');
}

function openArtifact(tab) {
  const panel = $('artifact');
  panel.classList.add('open');
  state.lastArt = tab || state.artifact || state.lastArt || 'model';
  panel.setAttribute('aria-hidden', 'false');
  syncSplit();
  state.artifact = tab || state.artifact || 'model';
  for (const button of document.querySelectorAll('.art-tab')) button.classList.toggle('active', button.dataset.art === state.artifact);
  for (const pane of document.querySelectorAll('.art-pane')) pane.classList.toggle('active', pane.id === `art-${state.artifact}`);
  if (state.artifact === 'files' && !$('tree').children.length) loadDir('.');
  if (state.artifact === 'settings') loadConfig();
  if (state.artifact === 'model') loadModels();
}

function closeArtifact() {
  $('artifact').classList.remove('open');
  $('artifact').setAttribute('aria-hidden', 'true');
  state.artifact = '';
  syncSplit();
}

/* ---------- syntax highlighting ---------- */
const LANG_BY_EXT = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'ts', tsx: 'ts', mts: 'ts',
  py: 'py', rs: 'rs', go: 'go', java: 'java', rb: 'rb', php: 'php',
  json: 'json', jsonc: 'json', css: 'css', scss: 'css', html: 'html', htm: 'html',
  svg: 'html', xml: 'html', sql: 'sql', yml: 'yaml', yaml: 'yaml', toml: 'toml',
  sh: 'sh', bash: 'sh', zsh: 'sh', md: 'md', markdown: 'md',
};
const LANG_LABEL = {
  js: 'JS', ts: 'TS', py: 'PY', rs: 'RS', go: 'GO', java: 'JAVA', rb: 'RB', php: 'PHP',
  json: 'JSON', css: 'CSS', html: 'HTML', sql: 'SQL', yaml: 'YAML', toml: 'TOML',
  sh: 'SH', md: 'MD', pipe: 'SCULPTA', text: 'TEXT',
};
const KEYWORDS = {
  js: 'break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return static super switch this throw try typeof var void while with yield async await of get set true false null undefined',
  ts: 'break case catch class const continue default delete do else export extends finally for function if import in instanceof interface let new return static super switch this throw try type typeof var void while yield async await of get set enum implements private public protected readonly abstract declare namespace as satisfies true false null undefined',
  py: 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield None True False self',
  rs: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while Some None Ok Err',
  go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false',
  java: 'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long new package private protected public return short static super switch this throw throws try void volatile while true false null',
  rb: 'alias and begin break case class def defined do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield',
  php: 'abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile extends final finally fn for foreach function global goto if implements include instanceof interface isset list namespace new or print private protected public require return static switch throw trait try unset use var while yield true false null',
  sql: 'select from where insert into values update set delete create table alter drop join left right inner outer full on group by order having limit offset as and or not null primary key foreign references index unique distinct union all case when then else end desc asc exists',
  yaml: 'true false null yes no on off',
  toml: 'true false',
  json: 'true false null',
  sh: 'if then else elif fi for while do done case esac function echo export local return cd source alias unset read set shift trap exit',
  pipe: 'box sphere cyl cylinder cone torus gear union cut intersect at rotate translate scale extrude revolve loft poly path text fillet chamfer mirror array',
};
const LINE_COMMENT = { js: '//', ts: '//', rs: '//', go: '//', java: '//', php: '//', css: null, html: null, py: '#', sh: '#', yaml: '#', toml: '#', rb: '#', pipe: '#', sql: '--', json: null, md: null };
const MAX_HIGHLIGHT = 160000;

function escapeChars(text) {
  return String(text).replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
}

function langForPath(filePath) {
  const ext = String(filePath || '').split('.').pop().toLowerCase();
  return LANG_BY_EXT[ext] || 'text';
}

function highlightSource(source, lang) {
  const text = String(source || '');
  if (text.length > MAX_HIGHLIGHT || lang === 'text' || lang === 'md') return escapeChars(text);
  const words = new Set((KEYWORDS[lang] || '').split(' ').filter(Boolean));
  const line = LINE_COMMENT[lang] || null;
  const block = ['js', 'ts', 'rs', 'go', 'java', 'php', 'css', 'html'].includes(lang);
  const isJson = lang === 'json';
  const isHtml = lang === 'html';
  const isCss = lang === 'css';
  let out = '';
  let i = 0;
  const emit = (cls, chunk) => {
    out += cls ? `<span class="tk-${cls}">${escapeChars(chunk)}</span>` : escapeChars(chunk);
  };
  const scanString = (start) => {
    const quote = text[start];
    let j = start + 1;
    while (j < text.length) {
      if (text[j] === '\\') { j += 2; continue; }
      if (text[j] === quote) { j += 1; break; }
      if (quote !== '`' && text[j] === '\n') break;
      j += 1;
    }
    return j;
  };
  while (i < text.length) {
    const ch = text[i];
    if (line && text.startsWith(line, i)) {
      let j = text.indexOf('\n', i);
      if (j < 0) j = text.length;
      emit('com', text.slice(i, j));
      i = j;
      continue;
    }
    if (block && ch === '/' && text[i + 1] === '*') {
      let j = text.indexOf('*/', i + 2);
      j = j < 0 ? text.length : j + 2;
      emit('com', text.slice(i, j));
      i = j;
      continue;
    }
    if (isHtml && ch === '<' && /[A-Za-z/!]/.test(text[i + 1] || '')) {
      let j = text.indexOf('>', i);
      j = j < 0 ? text.length : j + 1;
      const tag = text.slice(i, j);
      out += tag.replace(/(<\/?)([A-Za-z0-9-]+)|("[^"]*")|=|([A-Za-z-]+)(?==)/g, (match, open, name, quoted, eq, attr) => {
        if (name) return `${escapeChars(open)}<span class="tk-tag">${escapeChars(name)}</span>`;
        if (quoted) return `<span class="tk-str">${escapeChars(quoted)}</span>`;
        if (attr) return `<span class="tk-attr">${escapeChars(attr)}</span>`;
        return escapeChars(match);
      });
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const j = scanString(i);
      const raw = text.slice(i, j);
      const after = text.slice(j, j + 40).match(/^\s*:/);
      emit(isJson && after ? 'key' : 'str', raw);
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch) && !/[A-Za-z_$]/.test(text[i - 1] || '')) {
      let j = i;
      while (j < text.length && /[0-9a-fA-FxX._]/.test(text[j])) j += 1;
      emit('num', text.slice(i, j));
      i = j;
      continue;
    }
    if (/[A-Za-z_$@-]/.test(ch)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_$-]/.test(text[j])) j += 1;
      const word = text.slice(i, j);
      const rest = text.slice(j, j + 2);
      const prev = text[i - 1] || '';
      if (isCss && /^\s*:/.test(rest)) emit('key', word);
      else if (isCss && word.startsWith('@')) emit('kw', word);
      else if (words.has(word)) emit('kw', word);
      else if (/^\(/.test(rest) && /[\w.)]/.test(prev)) emit('fn', word);
      else emit('', word);
      i = j;
      continue;
    }
    emit('', ch);
    i += 1;
  }
  return out;
}

function lineNumbersHtml(count) {
  let html = '';
  for (let n = 1; n <= count; n += 1) html += `<span>${n}</span>`;
  return html;
}

function createEditor({ area, textarea, highlight, gutter, active, stats, position, wrapButton }) {
  const code = highlight.querySelector('code');
  const view = { lang: 'text', value: '', lineHeight: 19 };
  const sync = (force = false) => {
    const text = textarea.value;
    if (force || text !== view.value) {
      view.value = text;
      code.innerHTML = highlightSource(text, view.lang);
      const lines = text.split('\n').length;
      if (gutter) gutter.innerHTML = lineNumbersHtml(lines);
      if (stats) stats.textContent = `${lines} baris · ${text.length} karakter`;
    }
    highlight.scrollTop = textarea.scrollTop;
    highlight.scrollLeft = textarea.scrollLeft;
    if (gutter) gutter.scrollTop = textarea.scrollTop;
  };
  const placeCursor = () => {
    if (!active) return;
    const text = textarea.value.slice(0, textarea.selectionStart);
    const index = text.split('\n').length - 1;
    const column = text.length - text.lastIndexOf('\n');
    view.lineHeight = parseFloat(window.getComputedStyle(textarea).lineHeight) || 19;
    const padding = parseFloat(window.getComputedStyle(textarea).paddingTop) || 10;
    active.style.display = 'block';
    active.style.top = `${padding + index * view.lineHeight - textarea.scrollTop}px`;
    active.style.height = `${view.lineHeight}px`;
    if (position) position.textContent = `Ln ${index + 1}, Col ${column}`;
  };
  textarea.addEventListener('input', () => { sync(); placeCursor(); });
  textarea.addEventListener('scroll', () => { sync(); placeCursor(); });
  textarea.addEventListener('keyup', placeCursor);
  textarea.addEventListener('click', placeCursor);
  textarea.addEventListener('focus', placeCursor);
  if (wrapButton) {
    wrapButton.addEventListener('click', () => {
      const on = area.classList.toggle('wrap');
      wrapButton.setAttribute('aria-pressed', on ? 'true' : 'false');
      wrapButton.classList.toggle('active', on);
      sync();
    });
  }
  // model_live writes the textarea directly, so poll for external updates
  setInterval(() => { if (textarea.value !== view.value) sync(); }, 350);
  return {
    setLang(lang) { view.lang = lang || 'text'; sync(true); },
    setValue(text) {
      textarea.value = text;
      textarea.scrollTop = 0;
      textarea.scrollLeft = 0;
      textarea.setSelectionRange(0, 0);
      sync(true);
      placeCursor();
    },
    sync,
    placeCursor,
    focus() { textarea.focus(); },
  };
}

/* ---------- terminal ansi ---------- */
const ANSI_COLORS = {
  30: '#52525b', 31: '#f87171', 32: '#4ade80', 33: '#fbbf24', 34: '#60a5fa', 35: '#c084fc', 36: '#22d3ee', 37: '#e4e4e7',
  90: '#71717a', 91: '#fca5a5', 92: '#86efac', 93: '#fde68a', 94: '#93c5fd', 95: '#d8b4fe', 96: '#67e8f9', 97: '#fafafa',
};

function ansiToHtml(input) {
  const text = String(input || '').replace(/\r/g, '');
  const re = /\x1b\[([0-9;]*)m/g;
  let fg = '';
  let bold = false;
  let html = '';
  let last = 0;
  let match;
  const wrap = (chunk) => {
    if (!chunk) return '';
    const style = `${fg ? `color:${fg};` : ''}${bold ? 'font-weight:600;' : ''}`;
    return style ? `<span style="${style}">${escapeChars(chunk)}</span>` : escapeChars(chunk);
  };
  while ((match = re.exec(text))) {
    html += wrap(text.slice(last, match.index));
    for (const raw of match[1].split(';')) {
      const code = Number(raw);
      if (!raw || code === 0) { fg = ''; bold = false; }
      else if (code === 1) bold = true;
      else if (code === 2) fg = '#71717a';
      else if (code === 22) bold = false;
      else if (code === 39) fg = '';
      else if (ANSI_COLORS[code]) fg = ANSI_COLORS[code];
    }
    last = match.index + match[0].length;
  }
  html += wrap(text.slice(last));
  return html;
}

/* ---------- files helpers ---------- */
const FOLDER_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M1.6 4.2h4.2L7.4 6h7v7.8H1.6z"/></svg>';
const FILE_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M3.6 1.6h5.2L12.4 5v9.4H3.6z"/><path d="M8.6 1.6V5h3.8"/></svg>';

function extClass(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  const map = {
    js: 'ftype-js', mjs: 'ftype-js', cjs: 'ftype-js', jsx: 'ftype-js',
    ts: 'ftype-ts', tsx: 'ftype-ts', mts: 'ftype-ts',
    json: 'ftype-json', py: 'ftype-py', rs: 'ftype-rs', md: 'ftype-md',
    css: 'ftype-css', scss: 'ftype-css', html: 'ftype-html', htm: 'ftype-html',
    sh: 'ftype-sh', bash: 'ftype-sh', yml: 'ftype-yml', yaml: 'ftype-yml',
    png: 'ftype-img', jpg: 'ftype-img', jpeg: 'ftype-img', gif: 'ftype-img', svg: 'ftype-img', webp: 'ftype-img',
  };
  return map[ext] || '';
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

/* ---------- settings helpers ---------- */
const PROVIDERS = [
  { id: 'nvidia', label: 'NVIDIA NIM', env: 'NVIDIA_API_KEY', placeholder: 'nvapi-…' },
  { id: 'groq', label: 'Groq', env: 'GROQ_API_KEY', placeholder: 'gsk_…' },
  { id: 'openrouter', label: 'OpenRouter', env: 'OPENROUTER_API_KEY', placeholder: 'sk-or-…' },
  { id: 'openai', label: 'OpenAI', env: 'OPENAI_API_KEY', placeholder: 'sk-…' },
];
const PROVIDER_LABEL = { OPENAI_API_KEY: 'OpenAI', ANTHROPIC_API_KEY: 'Anthropic', GEMINI_API_KEY: 'Gemini', GROQ_API_KEY: 'Groq', OPENROUTER_API_KEY: 'OpenRouter', DEEPSEEK_API_KEY: 'DeepSeek', MISTRAL_API_KEY: 'Mistral', XAI_API_KEY: 'xAI', NVIDIA_API_KEY: 'NVIDIA NIM' };

function setProvider(id) {
  const provider = PROVIDERS.find((item) => item.id === id) || PROVIDERS[0];
  $('set-provider').value = provider.id;
  $('set-provider-label').textContent = provider.label;
  $('set-apikey').placeholder = provider.placeholder;
  for (const button of $('set-provider-menu').querySelectorAll('button')) {
    button.setAttribute('aria-selected', button.dataset.provider === provider.id ? 'true' : 'false');
  }
  for (const card of $('providers').querySelectorAll('.provider-card')) {
    card.classList.toggle('active', card.dataset.provider === provider.id);
  }
}

function setConn(target, state, text) {
  const box = $(target);
  if (!box) return;
  box.classList.remove('ok', 'busy', 'err');
  if (state) box.classList.add(state);
  const label = box.querySelector('span:last-child');
  if (label && text) label.textContent = text;
}

/* ---------- editors ---------- */
const codeEditor = createEditor({
  area: $('code-editor'),
  textarea: $('file-editor'),
  highlight: $('code-hl'),
  gutter: $('code-gutter'),
  active: $('code-active'),
  stats: $('code-stats'),
  position: $('code-pos'),
  wrapButton: $('file-wrap'),
});
const pipeEditor = createEditor({
  area: $('pipe-editor'),
  textarea: $('model-script'),
  highlight: $('pipe-hl'),
  gutter: $('pipe-gutter'),
});
pipeEditor.setLang('pipe');

/* ---------- 3d ---------- */
const modelLive = createModelLive({
  $,
  state,
  openArtifact,
  setAgent,
  mascotSay,
  toast,
  loadModels: () => { if (typeof loadModels === 'function') loadModels(); },
});

if (new URLSearchParams(window.location.search).has('debug')) {
  window.__exelynModelLive = modelLive;
}

function setModel(result) {
  if (!result || !result.glb) return;
  $('viewer').setAttribute('src', result.glb);
  if (result.png) $('viewer').setAttribute('poster', result.png);
  $('stage-empty').style.display = 'none';
  $('download').href = result.glb;
  $('download').setAttribute('aria-disabled', 'false');
}

async function loadModels() {
  try {
    const res = await api('/api/models');
    const data = await res.json();
    state.models = data.models || [];
    const gallery = $('gallery');
    gallery.textContent = '';
    $('gallery-count').textContent = String(state.models.length);
    for (const model of state.models.slice(0, 18)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.title = model.name;
      if (model.png) {
        const img = document.createElement('img');
        img.src = model.png;
        img.alt = model.name;
        chip.append(img);
      } else {
        const placeholder = document.createElement('span');
        placeholder.className = 'gallery-ph';
        placeholder.innerHTML = '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M32 8 54 20v24L32 56 10 44V20z"/><path d="M32 32v24M32 32 10 20M32 32l22-12"/></svg>';
        chip.append(placeholder);
      }
      const label = document.createElement('span');
      label.className = 'gallery-name';
      label.textContent = model.name;
      chip.append(label);
      chip.addEventListener('click', () => { setModel({ glb: model.glb, png: model.png }); });
      gallery.append(chip);
    }
  } catch {}
}

async function buildModel(event) {
  if (event) event.preventDefault();
  const script = $('model-script').value.trim();
  if (!script) { toast('Pipe masih kosong', true); return; }
  modelLive.beginDraft(script);
  const button = $('model-form').querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const res = await fetch('/api/model/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Web-Token': token() },
      body: JSON.stringify({ script, name: $('model-name').value }),
    });
    if (res.status === 401) { askToken(); throw new Error('token diperlukan'); }
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    let final = null;
    await readSSE(res, (event, data) => {
      if (event === 'step') modelLive.applyBuildStep(data);
      if (event === 'final') final = data;
    });
    if (final && final.ok) modelLive.finishBuild(final);
    else modelLive.failBuild(final || {});
    loadModels();
  } catch (err) {
    modelLive.failBuild({ error: err.message });
    toast(`3D: ${err.message}`, true);
  } finally {
    button.disabled = false;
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

/* ---------- files ---------- */
async function loadDir(rel) {
  try {
    const res = await api(`/api/files?path=${encodeURIComponent(rel || '.')}`);
    const data = await res.json();
    state.cwd = data.path || '.';
    state.entries = data.entries || [];
    renderTree();
    renderCrumbs();
    const label = state.cwd === '.' ? 'workspace' : `workspace/${state.cwd}`;
    $('file-dir').textContent = label;
    $('term-cwd').textContent = label;
  } catch (err) {
    toast(`Files: ${err.message}`, true);
  }
}

function renderTree() {
  const filter = ($('file-filter').value || '').trim().toLowerCase();
  const tree = $('tree');
  tree.textContent = '';
  const entries = (state.entries || []).filter((entry) => !filter || entry.name.toLowerCase().includes(filter));
  if (state.cwd !== '.' && !filter) {
    const up = document.createElement('div');
    up.className = 'tree-row dir';
    up.innerHTML = `<span class="t-ico">${FOLDER_SVG}</span><span class="t-name">..</span>`;
    up.addEventListener('click', () => loadDir(state.cwd.split('/').slice(0, -1).join('/') || '.'));
    tree.append(up);
  }
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'tree-empty';
    empty.textContent = filter ? `Tidak ada yang cocok dengan "${filter}".` : 'Folder kosong.';
    tree.append(empty);
  }
  for (const entry of entries) {
    const row = document.createElement('div');
    row.className = `tree-row ${entry.type === 'dir' ? 'dir' : 'file'}${entry.path === state.filePath ? ' active' : ''}`;
    row.tabIndex = 0;
    const icon = entry.type === 'dir' ? FOLDER_SVG : FILE_SVG;
    const size = entry.type === 'dir' ? '' : `<span class="t-size">${formatBytes(entry.size)}</span>`;
    row.innerHTML = `<span class="t-ico ${entry.type === 'dir' ? '' : extClass(entry.name)}">${icon}</span><span class="t-name">${escapeHtml(entry.name)}</span>${size}`;
    const open = () => (entry.type === 'dir' ? loadDir(entry.path) : openFile(entry.path));
    row.addEventListener('click', open);
    row.addEventListener('keydown', (event) => { if (event.key === 'Enter') open(); });
    tree.append(row);
  }
  $('file-count').textContent = `${entries.length} item`;
}

function renderCrumbs() {
  const crumbs = $('crumbs');
  crumbs.textContent = '';
  const root = document.createElement('button');
  root.type = 'button';
  root.textContent = 'workspace';
  root.addEventListener('click', () => loadDir('.'));
  crumbs.append(root);
  const parts = state.cwd === '.' ? [] : state.cwd.split('/').filter(Boolean);
  for (let i = 0; i < parts.length; i += 1) {
    const sep = document.createElement('span');
    sep.className = 'sep';
    sep.textContent = '/';
    crumbs.append(sep);
    const seg = document.createElement('button');
    seg.type = 'button';
    seg.textContent = parts[i];
    const target = parts.slice(0, i + 1).join('/');
    seg.addEventListener('click', () => loadDir(target));
    crumbs.append(seg);
  }
}

async function openFile(filePath) {
  try {
    const res = await api(`/api/file?path=${encodeURIComponent(filePath)}`);
    const data = await res.json();
    state.filePath = data.path;
    const lang = langForPath(data.path);
    $('file-path').textContent = data.path;
    $('file-glyph').className = `file-glyph ${extClass(data.path)}`;
    $('file-glyph').innerHTML = FILE_SVG;
    $('file-lang').textContent = LANG_LABEL[lang] || 'TEXT';
    $('file-meta').textContent = `${formatBytes(data.size)} · ${data.content.split('\n').length} baris`;
    $('file-save').disabled = false;
    codeEditor.setLang(lang);
    codeEditor.setValue(data.content);
    openArtifact('code');
    renderTree();
  } catch (err) {
    toast(`File: ${err.message}`, true);
  }
}

async function saveFile() {
  if (!state.filePath) return;
  try {
    await api('/api/file', { method: 'POST', body: JSON.stringify({ path: state.filePath, content: $('file-editor').value }) });
    const value = $('file-editor').value;
    $('file-meta').textContent = `${formatBytes(new Blob([value]).size)} · ${value.split('\n').length} baris`;
    toast(`Tersimpan: ${state.filePath}`);
  } catch (err) {
    toast(`Simpan gagal: ${err.message}`, true);
  }
}

/* ---------- terminal ---------- */
const QUICK = [
  ['git status', 'git status --short'],
  ['npm test', 'npm test'],
  ['ls', 'ls -la'],
  ['node -v', 'node -v'],
];

const termLog = { entries: [], chars: 0, queued: false };

function termRender() {
  termLog.queued = false;
  const out = $('term-out');
  out.innerHTML = termLog.entries.map((entry) => `<div class="line ${entry.cls}">${entry.html}</div>`).join('');
  out.scrollTop = out.scrollHeight;
}

function termWrite(text, cls = '') {
  if (!text) return;
  termLog.entries.push({ cls, raw: String(text), html: ansiToHtml(text) });
  termLog.chars += String(text).length;
  while (termLog.chars > 200000 && termLog.entries.length > 1) {
    termLog.chars -= termLog.entries.shift().raw.length;
  }
  if (!termLog.queued) {
    termLog.queued = true;
    requestAnimationFrame(termRender);
  }
}

async function runCommand(command) {
  openArtifact('terminal');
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

/* ---------- settings ---------- */
function renderTools(filter = '') {
  const query = filter.trim().toLowerCase();
  const list = state.tools.filter((tool) => !query || tool.name.toLowerCase().includes(query) || tool.toolset.toLowerCase().includes(query));
  const box = $('tool-list');
  box.textContent = '';
  for (const tool of list.slice(0, 120)) {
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
    $('set-version').textContent = `v${data.version}`;
    $('set-platform').textContent = data.platform;
    $('set-node').textContent = data.node;
    $('set-model').textContent = data.model;
    $('set-voice').textContent = data.voice;
    $('set-sculta').textContent = data.sculta ? 'sculta v0.4.7' : 'missing';
    $('composer-model').textContent = data.model;
    $('model-chip').textContent = data.model;
    if (data.shell) $('term-shell').textContent = data.shell;
    if (data.workspace) $('term-cwd').textContent = data.workspace;
    const active = (data.providers || []).filter((p) => p.set);
    $('provider-count').textContent = `${active.length} aktif`;
    const box = $('providers');
    box.textContent = '';
    for (const provider of data.providers || []) {
      const known = PROVIDERS.find((item) => item.env === provider.key);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `provider-card${provider.set ? ' on' : ''}`;
      card.dataset.provider = known ? known.id : provider.key.replace('_API_KEY', '').toLowerCase();
      card.innerHTML = `<i class="dot"></i><span>${escapeHtml(PROVIDER_LABEL[provider.key] || provider.key)}</span><small>${provider.set ? 'ready' : 'unset'}</small>`;
      if (known) {
        card.title = `Pakai ${known.label}`;
        card.addEventListener('click', () => setProvider(known.id));
      } else {
        card.disabled = true;
      }
      box.append(card);
    }
    setProvider($('set-provider').value);
  } catch (err) {
    toast(`Config: ${err.message}`, true);
  }
}

/* ---------- hero starters ---------- */
const STARTERS = [
  { icon: 'gear', title: 'Gear Mekanik 16T', sub: '3D · sculta pipe', script: 'g = gear(16, m=0.3, h=0.6, bore=0.25)\nb = cyl(0.2, 1.0)\n' },
  { icon: 'cube', title: 'Casing ESP32', sub: '3D · enclosure', script: 'a = box(2.4,1.6,0.8)\nb = box(2.1,1.3,0.7, at=(0,0,0.08))\nc = cut(a,b)\nd = cyl(0.25,0.9, at=(0.8,0.4,0))\ne = cut(c,d)\n' },
  { icon: 'search', title: 'Audit Repo', sub: 'chat · analysis', prompt: 'Audit struktur repo ini: ringkas arsitektur, risiko utama, dan 3 perbaikan prioritas.' },
  { icon: 'terminal', title: 'Jalankan Test', sub: 'chat · verify', prompt: 'Jalankan npm test, lalu ringkas hasil dan kegagalan yang ada.' },
];

function renderStarters() {
  const box = $('starters');
  box.textContent = '';
  for (const item of STARTERS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'starter';
    button.innerHTML = `<span class="ico">${iconSvg(item.icon)}</span><div><span>${escapeHtml(item.title)}</span><em>${escapeHtml(item.sub)}</em></div>`;
    button.addEventListener('click', () => {
      if (item.script) {
        $('model-script').value = item.script;
        $('model-name').value = item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        buildModel();
      } else {
        sendMessage(item.prompt);
      }
    });
    box.append(button);
  }
}

/* ---------- misc ---------- */
function startClock() {
  const tick = () => {
    const now = new Date();
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    document.title = `${h}:${m} · EXELYN`;
  };
  tick();
  setInterval(tick, 30000);
}

function startSprites() {
  const loop = (t) => {
    requestAnimationFrame(loop);
    const mascot = $('mascot');
    if (mascot) drawAxo(mascot, state.agent, t);
    const cube = $('empty-sprite');
    if (cube) drawCubeSprite(cube, t);
  };
  requestAnimationFrame(loop);
}

function autoGrow() {
  const el = $('input');
  el.style.height = 'auto';
  el.style.height = `${Math.min(220, el.scrollHeight)}px`;
}

/* ---------- wiring ---------- */
$('split-toggle').addEventListener('click', toggleSplit);
$('sidebar-toggle').addEventListener('click', () => {
  $('shell').classList.toggle('collapsed');
  layoutToggles();
});
initSplitDrag();

let typingTimer = 0;
const markTyping = () => {
  setAxoTyping(true);
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => setAxoTyping(false), 1200);
};
$('input').addEventListener('input', markTyping);
$('input').addEventListener('focus', () => setAxoTyping(true));
$('input').addEventListener('blur', () => setAxoTyping(false));
$('mascot-wrap').addEventListener('mouseenter', () => setAxoHover(true));
$('mascot-wrap').addEventListener('mouseleave', () => setAxoHover(false));

window.addEventListener('mousemove', (event) => {
  const canvas = $('mascot');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const reach = Math.max(240, window.innerWidth / 2);
  setAxoGaze((event.clientX - cx) / reach, (event.clientY - cy) / reach);
});

$('mascot-wrap').addEventListener('click', () => {
  pulseAxo(performance.now());
  mascotSay(MASCOT_LINES[Math.floor(Math.random() * MASCOT_LINES.length)]);
});
$('mascot-wrap').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  pulseAxo(performance.now());
  mascotSay(MASCOT_LINES[Math.floor(Math.random() * MASCOT_LINES.length)]);
});

$('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('input').value.trim();
  if (!text || state.busy) return;
  const wants3d = isModelIntent(text, { chip: state.tool3d });
  state.tool3d = false;
  $('input').value = '';
  autoGrow();
  if (wants3d) modelLive.beginDraft(text);
  sendMessage(text);
});
$('input').addEventListener('input', autoGrow);
$('input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    $('composer').requestSubmit();
  }
});
$('stop').addEventListener('click', () => { if (state.controller) state.controller.abort(); });
$('new-session').addEventListener('click', newSession);
layoutToggles();
$('art-close').addEventListener('click', closeArtifact);
for (const button of document.querySelectorAll('.art-tab')) button.addEventListener('click', () => openArtifact(button.dataset.art));
for (const button of document.querySelectorAll('.drawers button')) button.addEventListener('click', () => openArtifact(button.dataset.drawer));
for (const chip of document.querySelectorAll('[data-open]')) chip.addEventListener('click', () => {
  if (chip.dataset.open === 'model') state.tool3d = true;
  openArtifact(chip.dataset.open);
});
$('model-form').addEventListener('submit', buildModel);
$('wire').addEventListener('click', toggleWireframe);

/* stage controls */
$('stage-grid').addEventListener('click', () => {
  const off = $('stage').classList.toggle('no-grid');
  $('stage-grid').setAttribute('aria-pressed', off ? 'false' : 'true');
});
$('stage-reset').addEventListener('click', () => {
  const viewer = $('viewer');
  try {
    viewer.resetTurntableRotation();
    viewer.cameraOrbit = '0deg 75deg auto';
    viewer.cameraTarget = 'auto';
    viewer.fieldOfView = 'auto';
  } catch {}
  toast('Kamera direset');
});
$('stage-sample').addEventListener('click', () => {
  if (state.models && state.models.length) {
    setModel({ glb: state.models[0].glb, png: state.models[0].png });
    toast(`Contoh dimuat: ${state.models[0].name}`);
    return;
  }
  $('model-script').value = 'a = box(1.4,1.4,1.4)\nb = sphere(0.9, at=(0,0,1.2))\nc = union(a,b)';
  pipeEditor.sync(true);
  $('model-form').requestSubmit();
});

/* code toolbar */
$('file-copy').addEventListener('click', async () => {
  if (!state.filePath) return;
  try {
    await navigator.clipboard.writeText($('file-editor').value);
    toast('Isi file disalin');
  } catch {
    toast('Gagal menyalin', true);
  }
});

/* files toolbar */
$('file-filter').addEventListener('input', renderTree);
$('file-refresh').addEventListener('click', () => loadDir(state.cwd || '.'));

/* terminal toolbar */
$('term-clear').addEventListener('click', () => {
  termLog.entries = [];
  termLog.chars = 0;
  termRender();
});
$('term-copy').addEventListener('click', async () => {
  const text = termLog.entries.map((entry) => entry.raw).join('');
  if (!text.trim()) { toast('Log masih kosong', true); return; }
  try {
    await navigator.clipboard.writeText(text);
    toast('Log terminal disalin');
  } catch {
    toast('Gagal menyalin', true);
  }
});

/* settings: custom provider select + key visibility */
for (const provider of PROVIDERS) {
  const option = document.createElement('button');
  option.type = 'button';
  option.dataset.provider = provider.id;
  option.setAttribute('role', 'option');
  option.textContent = provider.label;
  option.addEventListener('click', () => {
    setProvider(provider.id);
    closeProviderMenu();
  });
  $('set-provider-menu').append(option);
}
function closeProviderMenu() {
  $('set-provider-menu').classList.remove('open');
  $('set-provider-btn').setAttribute('aria-expanded', 'false');
}
$('set-provider-btn').addEventListener('click', (event) => {
  event.stopPropagation();
  const open = $('set-provider-menu').classList.toggle('open');
  $('set-provider-btn').setAttribute('aria-expanded', open ? 'true' : 'false');
});
document.addEventListener('click', (event) => {
  if (!$('set-provider-select').contains(event.target)) closeProviderMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeProviderMenu();
});
$('set-key-toggle').addEventListener('click', () => {
  const input = $('set-apikey');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  $('set-key-toggle').setAttribute('aria-pressed', show ? 'true' : 'false');
  $('set-key-toggle').title = show ? 'Sembunyikan key' : 'Tampilkan key';
});
$('file-save').addEventListener('click', saveFile);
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
$('tool-search').addEventListener('input', () => renderTools($('tool-search').value));
async function loadRuntimeSettings() {
  try {
    const res = await api('/api/settings');
    const data = await res.json();
    setProvider(data.provider || 'nvidia');
    $('set-model-name').value = data.model || '';
    $('set-apikey').value = '';
    if (data.keySet) $('set-apikey').placeholder = '•••••• tersimpan';
    setConn('set-conn', data.keySet ? 'ok' : '', data.keySet ? 'tersimpan' : 'belum dikonfigurasi');
    setConn('set-status', '', data.keySet ? 'Key tersimpan di server.' : 'Key hanya disimpan lokal di server.');
  } catch (err) {
    setConn('set-status', 'err', err.message);
  }
}

$('set-save').addEventListener('click', async () => {
  const button = $('set-save');
  button.disabled = true;
  setConn('set-status', 'busy', 'Menguji key…');
  try {
    const res = await api('/api/settings', {
      method: 'POST',
      body: JSON.stringify({
        provider: $('set-provider').value,
        apiKey: $('set-apikey').value.trim(),
        model: $('set-model-name').value.trim(),
      }),
    });
    const data = await res.json();
    setConn('set-conn', 'ok', 'connected');
    setConn('set-status', 'ok', data.models ? `Tersimpan · ${data.models} model tersedia` : 'Tersimpan.');
    $('set-apikey').value = '';
    $('set-apikey').placeholder = '•••••• tersimpan';
    toast('Runtime model tersimpan');
  } catch (err) {
    setConn('set-status', 'err', err.message);
    toast(err.message, true);
  } finally {
    button.disabled = false;
  }
});

$('token-save').addEventListener('click', () => { setToken($('token-input').value.trim()); toast('Token disimpan'); });
$('token-modal-save').addEventListener('click', () => {
  setToken($('token-modal-input').value.trim());
  $('token-modal').classList.add('hidden');
  toast('Token disimpan');
});
$('token-modal-cancel').addEventListener('click', () => $('token-modal').classList.add('hidden'));
$('tts-play').addEventListener('click', () => speakText($('tts-text').value));
for (const [label, command] of QUICK) {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'chip';
  chip.textContent = label;
  chip.addEventListener('click', () => runCommand(command));
  $('quick').append(chip);
}

paintIcons();
$('token-input').value = token();
$('download').setAttribute('aria-disabled', 'true');
startClock();
window.addEventListener('resize', syncComposerHeight);
syncComposerHeight();
stickToBottom();
startSprites();
renderStarters();
initMobile();
loadConfig();
loadRuntimeSettings();
loadSessions().then(() => openSession(''));
loadModels();
loadTools();
