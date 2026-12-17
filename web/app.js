import { axoFailed, drawAxo, pulseAxo, setAxoGaze, setAxoHover, setAxoTyping } from '/axo.js';
import { codeBlock, renderMarkdown } from '/markdown.js';
import { iconSvg, paintIcons } from '/icons.js';
import { isModelIntent } from '/model_intent.js';
import { createModelLive } from '/model_live.js';
import { createVoiceNote } from '/vn.js';
import { fileIcon, folderIcon } from '/fileicons.js';
import {
  clearTerminal,
  ensureTerminal,
  refitTerminal,
  restartTerminal,
  runInTerminal,
  terminalText,
} from '/terminal.js';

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
  treeRoot: [],
  expanded: new Set(),
  controller: null,
  config: null,
  tool3d: false,
};

let toastTimer = 0;
let sessionRequest = 0;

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
  const head = $('m-sub');
  if (head) head.textContent = 'workspace';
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
    renderSessions();
  } catch {
    renderSessions();
  }
}

/* ---------- chat ---------- */
const COPY_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M15 5.5A2.5 2.5 0 0 0 12.5 3H6.5A2.5 2.5 0 0 0 4 5.5v6A2.5 2.5 0 0 0 6.5 14"/></svg>';
const SPEAK_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3l4 3.5V6L7 9.5z"/><path d="M15 9a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>';

function actionButton(label, icon, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'msg-act';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = icon;
  button.addEventListener('click', onClick);
  return button;
}

function quickActionBar(actions, taskId) {
  const bar = document.createElement('div');
  bar.className = 'quick-actions';
  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `qa-btn ${action.action}`;
    button.textContent = action.label;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const res = await api('/api/autonomous/action', {
          method: 'POST',
          body: JSON.stringify({ action: action.action, taskId: action.taskId || taskId }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        bar.querySelectorAll('button').forEach((item) => item.classList.add('done'));
        toast(action.action === 'undo' ? 'Dibatalkan' : action.action === 'approve' ? 'Disetujui' : 'Ditolak');
      } catch (err) {
        button.disabled = false;
        toast(`Aksi gagal: ${err.message}`, true);
      }
    });
    bar.append(button);
  }
  return bar;
}

function addMessage(role, text, ts, typing = false, meta = {}) {
  const node = document.createElement('div');
  node.className = `msg ${role === 'user' ? 'msg-user' : 'msg-agent'}${typing ? ' typing' : ''}`;
  if (meta.proactive || meta.sender === 'AGENT_PROACTIVE') node.classList.add('proactive');
  if (meta.urgency === 'HIGH') node.classList.add('urgency-high');
  if (meta.zone) node.dataset.zone = meta.zone;
  const body = document.createElement('div');
  body.className = 'body';
  if (role === 'user') {
    body.textContent = text;
    node.append(body);
  } else if (meta.kind === 'voice_note' && meta.vn) {
    const bubble = createVoiceNote(meta.vn, { transcript: text });
    body.append(bubble.node);
  } else {
    body.innerHTML = renderMarkdown(text);
  }

  if (role !== 'user') {
    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar';
    avatar.innerHTML = '<img src="/exelyn-logo.png" alt="EXELYN" width="24" height="24" loading="lazy" />';
    const main = document.createElement('div');
    main.className = 'msg-main';
    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    const time = document.createElement('time');
    time.className = 'msg-time';
    time.textContent = timeLabel(ts);
    actions.append(
      time,
      actionButton('Copy', COPY_ICON, () => {
        navigator.clipboard.writeText(body.textContent || '').then(() => toast('Disalin')).catch(() => toast('Clipboard tidak tersedia', true));
      }),
      actionButton('Bacakan', SPEAK_ICON, () => speakText(body.textContent)),
    );
    main.append(body);
    const quick = Array.isArray(meta.quickActions) && meta.quickActions.length ? quickActionBar(meta.quickActions, meta.taskId) : null;
    if (quick) main.append(quick);
    main.append(actions);
    node.append(avatar, main);
  }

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
  const panel = document.querySelector('.agent');
  const hero = $('hero');
  if (!wrap || !dock || !panel) return;
  if (docked) {
    if (wrap.parentElement !== dock) dock.append(wrap);
    wrap.classList.add('docked');
    panel.classList.add('mascot-docked');
    syncComposerHeight();
  } else {
    if (hero && wrap.parentElement !== hero) hero.prepend(wrap);
    wrap.classList.remove('docked');
    panel.classList.remove('mascot-docked');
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
  const request = ++sessionRequest;
  state.sessionId = id || '';
  try {
    const res = await api(`/api/session?id=${encodeURIComponent(state.sessionId)}`);
    const session = await res.json();
    if (request !== sessionRequest) return;
    state.sessionId = session.id === 'default' ? '' : session.id;
    $('chat-title').textContent = session.title || 'New session';
    const mobileTitle = $('m-title');
    if (mobileTitle) mobileTitle.textContent = session.title || 'New session';
    $('chat-sub').textContent = 'local workspace';
    $('messages').textContent = '';
    const messages = session.messages || [];
    if (!messages.length) {
      $('hero').classList.remove('hidden');
      dockMascot(false);
    } else {
      $('hero').classList.add('hidden');
      dockMascot(true);
      for (const msg of messages.slice(-80)) {
        addMessage(msg.role === 'user' ? 'user' : 'agent', String(msg.content || ''), msg.ts, false, {
          kind: msg.kind,
          vn: msg.vn,
          quickActions: msg.quickActions,
          urgency: msg.urgency,
          zone: msg.zone,
          taskId: msg.taskId,
          sender: msg.sender,
          proactive: msg.proactive || msg.sender === 'AGENT_PROACTIVE',
        });
      }
    }
    renderSessions();
    scrollDown();
    setDrawer(false);
  } catch (err) {
    if (request !== sessionRequest) return;
    toast(`Session: ${err.message}`, true);
  }
}

async function newSession() {
  try {
    window.exelynWorkbench?.setContext?.('');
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

function finishTurn(bubble, ok) {
  let foot = bubble.querySelector('.turn-foot');
  if (!foot) {
    foot = document.createElement('div');
    foot.className = 'turn-foot';
    (bubble.querySelector('.msg-main') || bubble).append(foot);
  }
  const seconds = ((Date.now() - (bubble.__started || Date.now())) / 1000).toFixed(1);
  foot.classList.toggle('err', !ok);
  foot.innerHTML = ok
    ? `<span class="tf-dot ok"></span>selesai · ${seconds}s`
    : `<span class="tf-dot err"></span>gagal · ${seconds}s`;
  bubble.classList.remove('typing');
}

async function sendMessage(text) {
  const context = window.exelynWorkbench?.getContext?.();
  if (context) text = `${text}\n\nKonteks file aktif: ${context}`;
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
      if (event === 'session') {
        if (data.id && data.id !== state.sessionId) {
          state.sessionId = data.id;
          sessionRequest += 1;
          if (data.title) {
            $('chat-title').textContent = data.title;
            const mobileTitle = $('m-title');
            if (mobileTitle) mobileTitle.textContent = data.title;
          }
        }
        return;
      }
      if (event === 'log') {
        const piece = answerTextFrom(data.line || '');
        if (!piece) return;
        termWrite(piece);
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
          } else if (window.exelynWorkbench && !window.exelynWorkbench.isMobile()) window.exelynWorkbench.setBottom(true);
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
        if (data.ok && data.vn) {
          body.appendChild(createVoiceNote(data.vn, { transcript: data.text || '' }));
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
        finishTurn(bubble, Boolean(data.ok));
        if (modelLive.sawComplete() && modelLive.current()) modelLive.appendModelCard(body, modelLive.current());
        setAgent(data.ok ? 'done' : 'idle');
      }
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      finishTurn(bubble, false);
      setAgent('idle');
    } else {
      body.innerHTML = renderMarkdown(answer || `Gagal: ${err.message}`);
      finishTurn(bubble, false);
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
    loadSessions();
  }
}

/* ---------- workspace layout ---------- */
function setDrawer(open) {
  $('shell').classList.toggle('drawer-open', Boolean(open));
  const menu = $('m-menu');
  if (menu) menu.setAttribute('aria-expanded', String(Boolean(open)));
}

function syncMobile() {
  const workbench = window.exelynWorkbench;
  if (!workbench || !workbench.isMobile()) return;
  if (state.artifact === 'terminal') workbench.setMode('terminal');
  else if (state.artifact === 'settings') workbench.setMode('settings');
  else if (state.artifact === 'code' || state.artifact === 'model') workbench.setMode('code');
}

function initMobile() {
  const menu = $('m-menu');
  if (menu) menu.addEventListener('click', () => setDrawer(!$('shell').classList.contains('drawer-open')));
  const scrim = $('m-scrim');
  if (scrim) scrim.addEventListener('click', () => setDrawer(false));
  const close = $('m-side-close');
  if (close) close.addEventListener('click', () => setDrawer(false));
  const compact = window.matchMedia('(max-width: 767px)');
  const phrase = () => {
    $('input').placeholder = compact.matches
      ? 'Ask anything…'
      : 'Ask EXELYN to build, debug, or model…';
  };
  phrase();
  compact.addEventListener('change', phrase);
  window.addEventListener('keydown', (event) => { if (event.key === 'Escape') setDrawer(false); });
  syncMobile();
}

/* ---------- workbench ---------- */
function layoutToggles() {
  const collapsed = $('shell').classList.contains('collapsed');
  const splitToggle = $('split-toggle');
  if (splitToggle) splitToggle.setAttribute('aria-pressed', String(!$('shell').classList.contains('agent-hidden')));
  const tabToggle = $('side-toggle');
  if (tabToggle) {
    tabToggle.setAttribute('aria-pressed', String(!collapsed));
    tabToggle.classList.toggle('on', !collapsed);
  }
}

function syncSplit() {
  const hidden = $('shell').classList.contains('agent-hidden');
  const toggle = $('split-toggle');
  if (toggle) {
    toggle.classList.toggle('on', !hidden);
    toggle.setAttribute('aria-pressed', String(!hidden));
  }
  layoutToggles();
}

function initSplitDrag() {
  const handle = $('split-handle');
  const shell = $('shell');
  let dragging = false;
  const move = (event) => {
    if (!dragging) return;
    const rect = shell.getBoundingClientRect();
    const width = Math.max(300, Math.min(560, rect.right - event.clientX));
    shell.style.setProperty('--agent-w', `${Math.round(width)}px`);
  };
  const stop = () => {
    dragging = false;
    handle.classList.remove('dragging');
    document.body.style.cursor = '';
  };
  handle.addEventListener('pointerdown', (event) => {
    if ($('shell').classList.contains('agent-hidden')) return;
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
  $('shell').classList.toggle('agent-hidden');
  syncSplit();
}

function openArtifact(tab) {
  const panel = $('artifact');
  panel.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');
  state.lastArt = tab || state.artifact || 'welcome';
  state.artifact = tab || 'welcome';
  const workbench = window.exelynWorkbench;
  if (state.artifact === 'files') {
    $('shell').classList.remove('collapsed');
    workbench?.setSidePanel('explorer');
    if (!$('tree').children.length) loadDir('.');
    workbench?.setMode('code');
    return;
  }
  if (state.artifact === 'terminal') {
    workbench?.setBottom(true);
    workbench?.setMode('terminal');
    return;
  }
  for (const pane of document.querySelectorAll('.art-pane')) pane.classList.toggle('active', pane.id === `art-${state.artifact}`);
  if (state.artifact === 'model') ensureViewer();
  window.dispatchEvent(new CustomEvent('exelyn:artifact', { detail: { tab: state.artifact } }));
  if (state.artifact === 'settings') loadConfig();
  if (state.artifact === 'model') loadModels();
  syncMobile();
}

function closeArtifact() {
  openArtifact('welcome');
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
const MAX_HIGHLIGHT = 160000;

function escapeChars(text) {
  return String(text).replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
}

function langForPath(filePath) {
  const ext = String(filePath || '').split('.').pop().toLowerCase();
  return LANG_BY_EXT[ext] || 'text';
}

const PRISM_LANG = {
  js: 'javascript', ts: 'typescript', py: 'python', rs: 'rust', go: 'go',
  java: 'java', rb: 'ruby', php: 'php', json: 'json', css: 'css', html: 'markup',
  sql: 'sql', yaml: 'yaml', toml: 'toml', sh: 'bash', md: 'markdown',
};

function highlightSource(source, lang) {
  const text = String(source || '');
  if (text.length > MAX_HIGHLIGHT) return escapeChars(text);
  const name = PRISM_LANG[lang];
  const grammar = name && window.Prism && window.Prism.languages[name];
  if (grammar) return window.Prism.highlight(text, grammar, name);
  return escapeChars(text);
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
let codeEditor = null;

function getCodeEditor() {
  if (!codeEditor) {
    codeEditor = createEditor({
      area: $('code-editor'),
      textarea: $('file-editor'),
      highlight: $('code-hl'),
      gutter: $('code-gutter'),
      active: $('code-active'),
      stats: $('code-stats'),
      position: $('code-pos'),
      wrapButton: $('file-wrap'),
    });
  }
  return codeEditor;
}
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

const MODEL_VIEWER_SRC = '/vendor/model-viewer.min.js';
let viewerScript = null;

function ensureViewer() {
  let viewer = $('viewer');
  if (viewer) return viewer;
  viewer = document.createElement('model-viewer');
  viewer.id = 'viewer';
  viewer.setAttribute('camera-controls', '');
  viewer.setAttribute('touch-action', 'pan-y');
  viewer.setAttribute('auto-rotate', '');
  viewer.setAttribute('auto-rotate-delay', '900');
  viewer.setAttribute('rotation-per-second', '16deg');
  viewer.setAttribute('shadow-intensity', '0.7');
  viewer.setAttribute('exposure', '0.92');
  viewer.setAttribute('environment-image', 'neutral');
  viewer.setAttribute('alt', 'EXELYN 3D model');
  $('stage').insertBefore(viewer, $('stage-empty'));
  if (!customElements.get('model-viewer') && !viewerScript) {
    viewerScript = document.createElement('script');
    viewerScript.type = 'module';
    viewerScript.src = MODEL_VIEWER_SRC;
    document.head.append(viewerScript);
  }
  return viewer;
}

function disposeViewer() {
  const viewer = $('viewer');
  if (!viewer) return;
  try {
    viewer.removeAttribute('src');
    if (typeof viewer.pause === 'function') viewer.pause();
  } catch {}
  viewer.remove();
  $('stage-empty').style.display = '';
  $('stage-live').hidden = true;
  $('build-steps').textContent = '';
}

function setModel(result) {
  if (!result || !result.glb) return;
  const viewer = ensureViewer();
  viewer.setAttribute('src', result.glb);
  if (result.png) viewer.setAttribute('poster', result.png);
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
  const viewer = $('viewer');
  const model = viewer ? viewer.model : null;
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
const treeCache = new Map();

async function fetchDir(dirPath) {
  const res = await api(`/api/files?path=${encodeURIComponent(dirPath || '.')}`);
  const data = await res.json();
  return data.entries || [];
}

async function loadDir(rel) {
  const target = rel || '.';
  try {
    if (target !== '.') {
      treeCache.set(target, await fetchDir(target));
      state.expanded.add(target);
      renderTree();
      return;
    }
    const entries = await fetchDir('.');
    treeCache.clear();
    treeCache.set('.', entries);
    state.treeRoot = entries;
    state.entries = entries;
    state.cwd = '.';
    renderTree();
    $('file-dir').textContent = 'workspace';
    $('term-cwd').textContent = 'workspace';
    const files = entries.filter((entry) => entry.type !== 'dir').length;
    window.dispatchEvent(new CustomEvent('exelyn:files', {
      detail: { count: entries.length, files, folders: entries.length - files, dir: 'workspace' },
    }));
  } catch (err) {
    toast(`Files: ${err.message}`, true);
  }
}

async function toggleDir(dirPath) {
  if (state.expanded.has(dirPath)) {
    state.expanded.delete(dirPath);
    renderTree();
    return;
  }
  state.expanded.add(dirPath);
  renderTree();
  if (treeCache.has(dirPath)) return;
  try {
    treeCache.set(dirPath, await fetchDir(dirPath));
  } catch (err) {
    state.expanded.delete(dirPath);
    toast(`Folder: ${err.message}`, true);
  }
  renderTree();
}

function treeRow(entry, options = {}) {
  const isDir = entry.type === 'dir';
  const expanded = isDir && state.expanded.has(entry.path);
  const row = document.createElement('div');
  row.className = `tree-row ${isDir ? 'dir' : 'file'}${entry.path === state.filePath ? ' active' : ''}`;
  row.tabIndex = 0;
  row.setAttribute('role', 'treeitem');
  if (isDir) row.setAttribute('aria-expanded', String(expanded));
  const chev = isDir
    ? `<span class="t-chev${expanded ? ' open' : ''}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4l4 4-4 4"/></svg></span>`
    : '<span class="t-chev"></span>';
  const icon = isDir ? folderIcon(entry.name) : fileIcon(entry.name);
  const size = isDir || options.hideSize ? '' : `<span class="t-size">${formatBytes(entry.size)}</span>`;
  row.innerHTML = `${chev}<span class="t-ico">${icon}</span><span class="t-name">${escapeHtml(options.label || entry.name)}</span>${size}`;
  const open = () => (isDir ? toggleDir(entry.path) : openFile(entry.path));
  row.addEventListener('click', open);
  row.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
    else if (event.key === 'ArrowRight' && isDir && !expanded) open();
    else if (event.key === 'ArrowLeft' && isDir && expanded) open();
  });
  return row;
}

function treeNote(text) {
  const note = document.createElement('div');
  note.className = 'tree-empty';
  note.textContent = text;
  return note;
}

function renderBranch(container, entries) {
  for (const entry of entries) {
    container.append(treeRow(entry));
    if (entry.type !== 'dir' || !state.expanded.has(entry.path)) continue;
    const kids = document.createElement('div');
    kids.className = 'tree-kids';
    kids.setAttribute('role', 'group');
    const children = treeCache.get(entry.path);
    if (!children) kids.append(treeNote('Memuat...'));
    else if (!children.length) kids.append(treeNote('Folder kosong.'));
    else renderBranch(kids, children);
    container.append(kids);
  }
}

function renderTree() {
  const filter = ($('file-filter').value || '').trim().toLowerCase();
  const tree = $('tree');
  tree.textContent = '';
  const root = state.treeRoot || [];
  if (!filter) {
    if (root.length) renderBranch(tree, root);
    else tree.append(treeNote('Folder kosong.'));
  } else {
    const flat = [];
    const walk = (entries) => {
      for (const entry of entries) {
        flat.push(entry);
        const kids = treeCache.get(entry.path);
        if (kids) walk(kids);
      }
    };
    walk(root);
    const hits = flat.filter((entry) => entry.path.toLowerCase().includes(filter));
    if (!hits.length) tree.append(treeNote(`Tidak ada yang cocok dengan "${filter}".`));
    for (const entry of hits) tree.append(treeRow(entry, { label: entry.path }));
  }
  $('file-count').textContent = `${root.length} item`;
}

const fileCache = new Map();

async function openFile(filePath) {
  try {
    const res = await api(`/api/file?path=${encodeURIComponent(filePath)}`);
    const data = await res.json();
    fileCache.set(data.path, data.content);
    showFile(data.path, data.content, data.size);
    renderTree();
  } catch (err) {
    toast(`File: ${err.message}`, true);
  }
}

function showFile(filePath, content, size) {
  const text = content !== undefined ? content : fileCache.get(filePath);
  if (text === undefined) { openFile(filePath); return; }
  state.filePath = filePath;
  const lang = langForPath(filePath);
  $('file-path').textContent = filePath;
  $('file-glyph').className = 'file-glyph';
  $('file-glyph').innerHTML = fileIcon(filePath);
  $('file-lang').textContent = LANG_LABEL[lang] || 'TEXT';
  $('file-meta').textContent = `${formatBytes(size !== undefined ? size : new Blob([text]).size)} · ${text.split('\n').length} baris`;
  $('file-save').disabled = false;
  const editor = getCodeEditor();
  editor.setLang(lang);
  editor.setValue(text);
  window.dispatchEvent(new CustomEvent('exelyn:file-open', {
    detail: { path: filePath, size: size !== undefined ? size : new Blob([text]).size, lang },
  }));
  openArtifact('code');
  window.dispatchEvent(new CustomEvent('exelyn:lang', { detail: { path: filePath } }));
  renderTree();
}

async function saveFile() {
  if (!state.filePath) return;
  try {
    const value = $('file-editor').value;
    await api('/api/file', { method: 'POST', body: JSON.stringify({ path: state.filePath, content: value }) });
    fileCache.set(state.filePath, value);
    $('file-meta').textContent = `${formatBytes(new Blob([value]).size)} · ${value.split('\n').length} baris`;
    window.dispatchEvent(new CustomEvent('exelyn:file-saved', { detail: { path: state.filePath } }));
    toast(`Tersimpan: ${state.filePath}`);
  } catch (err) {
    toast(`Simpan gagal: ${err.message}`, true);
  }
}

/* ---------- terminal ---------- */
const termLog = { entries: [], chars: 0, queued: false };

function bottomOpen() {
  const panel = $('bottom');
  return Boolean(panel) && !panel.classList.contains('closed');
}

function termRender() {
  termLog.queued = false;
  if (!bottomOpen()) return;
  const out = $('term-log');
  if (!out) return;
  out.innerHTML = termLog.entries.map((entry) => `<div class="line ${entry.cls}">${entry.html}</div>`).join('');
  out.scrollTop = out.scrollHeight;
}

function termWrite(text, cls = '') {
  if (!text) return;
  termLog.entries.push({ cls, raw: String(text), html: ansiToHtml(text) });
  termLog.chars += String(text).length;
  while ((termLog.chars > 120000 || termLog.entries.length > 240) && termLog.entries.length > 1) {
    termLog.chars -= termLog.entries.shift().raw.length;
  }
  if (!bottomOpen()) return;
  if (!termLog.queued) {
    termLog.queued = true;
    requestAnimationFrame(termRender);
  }
}

window.addEventListener('exelyn:bottom', (event) => {
  if (!event.detail || !event.detail.open) return;
  ensureTerminal();
  requestAnimationFrame(() => refitTerminal());
  termRender();
});

function showTerminal() {
  const panel = $('bottom');
  if (!panel || panel.classList.contains('closed')) openArtifact('terminal');
  ensureTerminal();
  requestAnimationFrame(() => refitTerminal());
}

function runCommand(command) {
  showTerminal();
  runInTerminal(command);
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
    window.dispatchEvent(new CustomEvent('exelyn:model', { detail: { model: data.model } }));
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

function autoGrow() {
  const el = $('input');
  el.style.height = 'auto';
  el.style.height = `${Math.min(220, el.scrollHeight)}px`;
}

/* ---------- wiring ---------- */
$('split-toggle').addEventListener('click', toggleSplit);
const toggleSidebar = () => {
  if (window.matchMedia('(max-width: 767px)').matches) {
    $('m-explorer')?.click();
    return;
  }
  $('shell').classList.toggle('collapsed');
  layoutToggles();
};
$('side-toggle').addEventListener('click', toggleSidebar);
initSplitDrag();

/* ---------- mascot ---------- */
let mascotRaf = 0;
let mascotFallback = false;

function mascotLoop(t) {
  const canvas = $('mascot');
  if (!canvas) {
    mascotRaf = 0;
    return;
  }
  drawAxo(canvas, state.agent, t);
  if (!mascotFallback && axoFailed()) {
    mascotFallback = true;
    canvas.classList.add('hidden');
    $('mascot-fallback')?.classList.remove('hidden');
  }
  mascotRaf = document.hidden ? 0 : requestAnimationFrame(mascotLoop);
}

function startMascot() {
  if (!mascotRaf && !document.hidden) mascotRaf = requestAnimationFrame(mascotLoop);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    window.cancelAnimationFrame(mascotRaf);
    mascotRaf = 0;
  } else {
    startMascot();
  }
});
startMascot();

let typingTimer = 0;
const markTyping = () => {
  setAxoTyping(true);
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => setAxoTyping(false), 1200);
};
$('input').addEventListener('input', markTyping);
$('input').addEventListener('focus', () => setAxoTyping(true));
$('input').addEventListener('blur', () => setAxoTyping(false));

const mascotWrap = $('mascot-wrap');
mascotWrap.addEventListener('mouseenter', () => setAxoHover(true));
mascotWrap.addEventListener('mouseleave', () => setAxoHover(false));

window.addEventListener('mousemove', (event) => {
  const canvas = $('mascot');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width) return;
  const reach = Math.max(240, window.innerWidth / 2);
  setAxoGaze((event.clientX - (rect.left + rect.width / 2)) / reach, (event.clientY - (rect.top + rect.height / 2)) / reach);
});

const greet = () => {
  pulseAxo();
  mascotSay(MASCOT_LINES[Math.floor(Math.random() * MASCOT_LINES.length)]);
};
mascotWrap.addEventListener('click', greet);
mascotWrap.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  greet();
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
$('art-close')?.addEventListener('click', closeArtifact);
for (const button of document.querySelectorAll('.art-tab')) button.addEventListener('click', () => openArtifact(button.dataset.art));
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
$('term-new').addEventListener('click', () => {
  showTerminal();
  requestAnimationFrame(() => {
    restartTerminal();
    toast('Terminal baru dijalankan');
  });
});
$('term-clear').addEventListener('click', () => {
  showTerminal();
  restartTerminal();
  termLog.entries = [];
  termLog.chars = 0;
  termRender();
  toast('Sesi terminal dihentikan');
});
$('term-copy').addEventListener('click', async () => {
  const panel = $('bottom');
  const text = panel && panel.classList.contains('logs') ? termLog.entries.map((entry) => entry.raw).join('') : terminalText();
  if (!text.trim()) { toast('Belum ada output', true); return; }
  try {
    await navigator.clipboard.writeText(text);
    toast('Output terminal disalin');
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

paintIcons();
$('token-input').value = token();
$('download').setAttribute('aria-disabled', 'true');
startClock();
window.addEventListener('resize', syncComposerHeight);
syncComposerHeight();
stickToBottom();
renderStarters();
initMobile();
loadConfig();
loadRuntimeSettings();
loadSessions().then(() => openSession(''));
loadDir('.');
loadTools();
connectEvents();
$('notif-enable')?.addEventListener('click', enableNotifications);

const seenChat = new Set();
function handleIncomingChat(message) {
  if (!message || !message.id || seenChat.has(message.id)) return;
  seenChat.add(message.id);
  if (seenChat.size > 400) seenChat.clear();
  if (message.sessionId && message.sessionId !== state.sessionId) {
    loadSessions();
    return;
  }
  const role = message.sender === 'USER' ? 'user' : 'agent';
  addMessage(role, String(message.content || ''), message.createdAt || Date.now(), false, {
    kind: message.kind,
    vn: message.vn,
    quickActions: message.quickActions,
    urgency: message.urgency,
    zone: message.zone,
    taskId: message.taskId,
    sender: message.sender,
    proactive: message.sender === 'AGENT_PROACTIVE',
  });
  if (message.sender !== 'USER') {
    setAgent('done');
    loadSessions();
  }
}

function showNativeNotification(payload) {
  if (!('Notification' in window) || window.Notification.permission !== 'granted') return false;
  if (!document.hidden) return false;
  try {
    const note = new window.Notification(payload.title || 'EXELYN', {
      body: payload.body || '',
      tag: payload.id || 'exelyn',
      icon: '/favicon.png',
      silent: payload.urgency === 'LOW',
    });
    note.onclick = () => { window.focus(); note.close(); };
    return true;
  } catch {
    return false;
  }
}

function connectEvents() {
  if (typeof EventSource === 'undefined') return;
  const source = new EventSource(`/api/events?token=${encodeURIComponent(token())}`);
  source.addEventListener('chat', (event) => {
    try { handleIncomingChat(JSON.parse(event.data)); } catch {}
  });
  source.addEventListener('notify', (event) => {
    try {
      const payload = JSON.parse(event.data);
      if (!showNativeNotification(payload) && payload.urgency === 'HIGH') toast(`${payload.title}: ${payload.body}`, false);
    } catch {}
  });
  source.addEventListener('autonomy:status', () => {});
  source.addEventListener('session', () => loadSessions());
}

async function enableNotifications() {
  if (!('Notification' in window)) { toast('Notifikasi browser tidak tersedia', true); return; }
  const result = await window.Notification.requestPermission();
  toast(result === 'granted' ? 'Notifikasi aktif' : 'Notifikasi ditolak', result !== 'granted');
}

window.addEventListener('exelyn:tab-closed', (event) => {
  if (event.detail && event.detail.tab === 'model') disposeViewer();
});

/* ---------- workbench bridge ---------- */
window.exelynApp = {
  state,
  openFile,
  showFile,
  saveFile,
  loadDir,
  openArtifact,
  closeArtifact,
  newSession,
  ensureViewer,
  disposeViewer,
  syncLayout: () => { layoutToggles(); syncSplit(); },
  runCommand,
  terminal: { ensure: ensureTerminal, refit: refitTerminal, restart: restartTerminal, clear: clearTerminal },
};
