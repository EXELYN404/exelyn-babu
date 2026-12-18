// EXELYN Screen & Live client: mode switch, screen share, voice, guide overlay.
/* global Event, MediaRecorder, btoa */

const $ = (id) => document.getElementById(id);
const app = () => window.exelynApp || null;

const state = {
  mode: 'dry-run',
  live: false,
  busy: false,
  stream: null,
  video: null,
  timer: 0,
  lastHash: '',
  lastSentAt: 0,
  frame: null,
  card: null,
  recognition: null,
  recorder: null,
  chunks: [],
  guideTimer: 0,
  adapterWarned: false,
  adapter: null,
};

function token() {
  return localStorage.getItem('exelyn_token') || '';
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers['Content-Type'] = 'application/json';
  if (token()) headers['X-Web-Token'] = token();
  const res = await fetch(path, { ...options, headers, cache: 'no-store' });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try { detail = (await res.json()).error || detail; } catch {}
    throw new Error(detail);
  }
  return res.json();
}

function toast(message, error = false) {
  if (app()?.toast) app().toast(message, error);
}

function modeLabel(mode) {
  return ({ background: 'Background', drive: 'Drive', guide: 'Guide', 'dry-run': 'Dry-Run' })[mode] || mode;
}

function applyMode(mode) {
  state.mode = mode;
  for (const button of document.querySelectorAll('#screen-modes button')) {
    button.classList.toggle('active', button.dataset.mode === mode);
  }
  const label = $('live-mode');
  if (label) label.textContent = modeLabel(mode);
}

async function setMode(mode, silent = false) {
  if (!silent && state.adapter && state.adapter.available === false && (mode === 'background' || mode === 'drive')) {
    toast('Mode ini butuh akses layar lokal. Di server ini gunakan Guide atau Dry-Run.', true);
    return false;
  }
  const previous = state.mode;
  applyMode(mode);
  try {
    const result = await api('/api/screen/mode', { method: 'POST', body: JSON.stringify({ mode }) });
    if (result.ok === false) {
      applyMode(result.mode || previous);
      if (!silent) toast(result.error || 'Mode tidak dapat diubah', true);
      return false;
    }
    if (!silent) toast(`Mode layar: ${modeLabel(mode)}`);
    return true;
  } catch (err) {
    applyMode(previous);
    if (!silent) toast(err.message, true);
    return false;
  }
}

function setLiveIndicator(on) {
  state.live = on;
  for (const id of ['live-toggle', 'screen-live-chip']) {
    const button = $(id);
    if (button) button.setAttribute('aria-pressed', String(on));
  }
  const stateLabel = $('live-state');
  if (stateLabel) {
    stateLabel.classList.toggle('on', on);
    const text = stateLabel.querySelector('span');
    if (text) text.textContent = on ? 'Live' : 'Nonaktif';
  }
  $('live-empty')?.classList.toggle('hidden', on);
}

function formatBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function log(text, kind = '') {
  const box = $('live-log');
  if (!box) return;
  const row = document.createElement('div');
  row.className = `live-item ${kind}`;
  const time = document.createElement('time');
  time.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const span = document.createElement('span');
  span.textContent = text;
  row.append(time, span);
  box.prepend(row);
  while (box.children.length > 60) box.lastElementChild.remove();
}

function meta(text) {
  if ($('live-meta')) $('live-meta').textContent = text;
}

function ensureCard(text) {
  const messages = $('messages');
  if (!messages) return null;
  const card = document.createElement('div');
  card.className = 'screen-run';
  card.innerHTML = '<div class="screen-run-head"><b>EXELYN Screen</b><span class="badge-mode"></span></div><div class="screen-run-steps"></div>';
  card.querySelector('.badge-mode').textContent = modeLabel(state.mode);
  messages.append(card);
  $('hero')?.classList.add('hidden');
  const stream = $('stream');
  if (stream) stream.scrollTop = stream.scrollHeight;
  state.card = card;
  addStep(`Menyiapkan: ${text}`, '');
  return card;
}

function addStep(text, kind = 'ok') {
  if (!state.card) return;
  const box = state.card.querySelector('.screen-run-steps');
  if (!box) return;
  const row = document.createElement('div');
  row.className = `screen-run-step ${kind}`;
  const dot = document.createElement('i');
  const span = document.createElement('span');
  span.textContent = text;
  row.append(dot, span);
  box.append(row);
  const stream = $('stream');
  if (stream) stream.scrollTop = stream.scrollHeight;
}

async function run(text) {
  const value = String(text || '').trim();
  if (!value) return;
  if (state.busy) { toast('Tunggu langkah sebelumnya selesai', true); return; }
  state.busy = true;
  app()?.addMessage?.('user', value, Date.now());
  ensureCard(value);
  try {
    const data = await api('/api/screen/command', { method: 'POST', body: JSON.stringify({ text: value }) });
    const result = data.result || {};
    if (result.ok === false) addStep(result.error || result.reason || 'Gagal', 'err');
    else if (result.source === 'grammar') {
      const simulated = result.result?.simulated ? ' (simulasi)' : '';
      addStep(result.describe ? `Lokal: ${result.describe}${simulated}` : 'Perintah lokal selesai', 'ok');
    } else addStep(`Planner selesai · ${result.actions || 0} langkah`, 'ok');
    if (data.status?.session?.mode) applyMode(data.status.session.mode);
  } catch (err) {
    addStep(err.message, 'err');
    toast(err.message, true);
  } finally {
    state.busy = false;
  }
}

/* ---------- live screen share ---------- */
async function startLive() {
  if (state.live) return;
  if (!navigator.mediaDevices?.getDisplayMedia) {
    toast('Berbagi layar tidak didukung browser ini', true);
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 4, max: 6 } },
      audio: false,
    });
    state.stream = stream;
    const video = $('live-video');
    state.video = video;
    video.srcObject = stream;
    await video.play().catch(() => {});
    setLiveIndicator(true);
    $('live-empty')?.classList.add('hidden');
    stream.getVideoTracks()[0]?.addEventListener('ended', () => stopLive('share-ended'));
    log('Layar dibagikan', 'ok');
    loopFrames();
  } catch (err) {
    const message = err.name === 'NotAllowedError'
      ? 'Izin berbagi layar ditolak'
      : err.name === 'NotFoundError' || err.name === 'NotReadableError'
        ? 'Sumber layar tidak tersedia'
        : 'Gagal memulai berbagi layar';
    toast(message, true);
  }
}

function stopLive(reason = 'manual') {
  if (state.timer) clearInterval(state.timer);
  state.timer = 0;
  if (state.stream) {
    for (const track of state.stream.getTracks()) track.stop();
  }
  state.stream = null;
  state.lastHash = '';
  setLiveIndicator(false);
  if (reason !== 'share-ended') log('Berbagi layar dihentikan');
  else log('Berbagi layar berakhir');
}

function frameSignature(ctx) {
  const sample = ctx.getImageData(0, 0, 64, 36).data;
  let signature = '';
  for (let i = 0; i < sample.length; i += 16) {
    signature += String.fromCharCode(33 + (sample[i] >> 3));
  }
  return signature;
}

function loopFrames() {
  if (state.timer) clearInterval(state.timer);
  const preview = $('live-preview');
  const context = preview?.getContext('2d');
  const video = state.video;
  if (!preview || !context || !video) return;
  state.timer = window.setInterval(async () => {
    if (!state.stream || video.readyState < 2) return;
    const width = preview.width;
    const height = preview.height;
    context.drawImage(video, 0, 0, width, height);
    const signature = frameSignature(context);
    const now = Date.now();
    if (signature === state.lastHash) return;
    if (now - state.lastSentAt < 700) return;
    state.lastHash = signature;
    state.lastSentAt = now;
    try {
      const dataUrl = preview.toDataURL('image/jpeg', 0.62);
      const data = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const bytes = Math.round((data.length * 3) / 4);
      await api('/api/screen/frame', {
        method: 'POST',
        body: JSON.stringify({
          data,
          mime: 'image/jpeg',
          width,
          height,
          target: { app: 'browser', title: document.title },
        }),
      });
      meta(`Frame ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })} · ${formatBytes(bytes)}`);
    } catch (err) {
      log(`Frame gagal: ${err.message}`, 'err');
    }
  }, 800);
}

/* ---------- voice ---------- */
function startRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const chip = $('voice-chip');
  if (!SR) { toast('Speech recognition tidak tersedia; gunakan Chrome/Edge', true); return false; }
  const recognition = new SR();
  recognition.lang = 'id-ID';
  recognition.interimResults = false;
  recognition.continuous = false;
  recognition.onresult = (event) => {
    const text = String(event.results?.[0]?.[0]?.transcript || '').trim();
    if (!text) return;
    chip?.classList.remove('listening');
    if (state.live) run(text);
    else {
      const input = $('input');
      if (input) {
        input.value = text;
        input.dispatchEvent(new Event('input'));
        $('composer')?.requestSubmit();
      }
    }
  };
  recognition.onerror = (event) => {
    chip?.classList.remove('listening');
    if (event.error !== 'aborted') toast(`Voice: ${event.error}`, true);
  };
  recognition.onend = () => chip?.classList.remove('listening');
  recognition.start();
  chip?.classList.add('listening');
  state.recognition = recognition;
  return true;
}

async function startRecorder() {
  if (!navigator.mediaDevices?.getUserMedia) { toast('Mikrofon tidak tersedia', true); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    state.recorder = recorder;
    state.chunks = [];
    recorder.ondataavailable = (event) => { if (event.data.size) state.chunks.push(event.data); };
    recorder.onstop = async () => {
      for (const track of stream.getTracks()) track.stop();
      $('voice-chip')?.classList.remove('listening');
      const blob = new Blob(state.chunks, { type: recorder.mimeType || 'audio/webm' });
      if (!blob.size) return;
      const buffer = await blob.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const data = btoa(binary);
      try {
        const result = await api('/api/screen/audio', { method: 'POST', body: JSON.stringify({ data, mime: blob.type }) });
        if (result.text) run(result.text);
      } catch (err) {
        toast(`STT: ${err.message}`, true);
      }
    };
    recorder.start();
    $('voice-chip')?.classList.add('listening');
    toast('Merekam… tekan Voice lagi untuk mengirim');
  } catch (err) {
    toast(`Mikrofon: ${err.message}`, true);
  }
}

function toggleVoice() {
  const chip = $('voice-chip');
  if (state.recognition) {
    state.recognition.abort();
    state.recognition = null;
    chip?.classList.remove('listening');
    return;
  }
  if (state.recorder && state.recorder.state === 'recording') {
    state.recorder.stop();
    state.recorder = null;
    return;
  }
  const started = startRecognition();
  if (!started) startRecorder();
}

/* ---------- guide overlay ---------- */
function drawGuide(overlay) {
  const canvas = $('guide-overlay');
  if (!canvas || !overlay) return;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const scaleX = canvas.width / (state.frame?.width || 1920);
  const scaleY = canvas.height / (state.frame?.height || 1080);
  ctx.save();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.95)';
  ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
  ctx.lineWidth = 3;
  if (overlay.kind === 'point') {
    const x = overlay.x * scaleX;
    const y = overlay.y * scaleY;
    ctx.beginPath();
    ctx.arc(x, y, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (overlay.kind === 'region') {
    ctx.fillRect(overlay.x * scaleX, overlay.y * scaleY, overlay.w * scaleX, overlay.h * scaleY);
    ctx.strokeRect(overlay.x * scaleX, overlay.y * scaleY, overlay.w * scaleX, overlay.h * scaleY);
  }
  const label = String(overlay.label || '');
  if (label) {
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    const textWidth = Math.min(300, ctx.measureText(label).width);
    const x = Math.min(canvas.width - textWidth - 20, Math.max(10, (overlay.x || 20) * scaleX));
    const y = Math.min(canvas.height - 16, Math.max(22, (overlay.y || 20) * scaleY - 34));
    ctx.fillStyle = 'rgba(12, 12, 14, 0.9)';
    ctx.fillRect(x - 8, y - 16, textWidth + 16, 26);
    ctx.fillStyle = '#fde68a';
    ctx.fillText(label.slice(0, 60), x, y + 2);
  }
  ctx.restore();
  clearTimeout(state.guideTimer);
  state.guideTimer = window.setTimeout(() => ctx.clearRect(0, 0, canvas.width, canvas.height), 2600);
}

/* ---------- engine events ---------- */
function handleEvent(event) {
  if (!event || !event.type) return;
  switch (event.type) {
    case 'screen:frame': {
      state.frame = event;
      if (!state.live && event.dataUrl) {
        const img = new Image();
        img.onload = () => {
          const canvas = $('live-preview');
          const ctx = canvas?.getContext('2d');
          if (ctx) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        };
        img.src = event.dataUrl;
        $('live-empty')?.classList.add('hidden');
      }
      meta(`Frame #${event.seq || 0} · ${formatBytes(event.bytes)}`);
      break;
    }
    case 'screen:plan':
      addStep(`Merencanakan: ${event.text || ''}`, '');
      log(`Rencana: ${event.text || ''}`);
      break;
    case 'screen:action': {
      const label = event.describe || event.action?.kind || 'Aksi';
      if (event.phase === 'done') {
        addStep(label, event.rejected ? 'err' : event.guided ? 'guide' : 'ok');
        log(`${label}${event.simulated ? ' · simulasi' : ''}${event.guided ? ' · panduan' : ''}`, 'ok');
      } else {
        log(label);
      }
      break;
    }
    case 'screen:guide':
      drawGuide(event.overlay);
      addStep(`Panduan: ${event.describe || ''}`, 'guide');
      break;
    case 'screen:confirm':
      window.dispatchEvent(new CustomEvent('exelyn:screen-confirm', { detail: event }));
      log(`Konfirmasi: ${event.reason || event.category}`, 'guide');
      break;
    case 'screen:blocked':
      addStep(`Diblokir: ${event.reason || ''}`, 'err');
      log(`Diblokir: ${event.reason || ''}`, 'err');
      toast(event.reason || 'Aksi diblokir', true);
      break;
    case 'screen:error':
      log(event.message || 'Kesalahan', 'err');
      if (!/planner|provider/i.test(event.message || '')) addStep(event.message || 'Kesalahan', 'err');
      break;
    case 'screen:stop':
      setLiveIndicator(false);
      addStep('Dihentikan', 'err');
      log(`Emergency stop (${event.reason || 'manual'})`, 'err');
      stopLive('stopped');
      break;
    case 'screen:takeover':
      addStep('Kontrol diambil alih pengguna', 'guide');
      log('Pengguna mengambil alih kontrol', 'guide');
      break;
    case 'screen:mode':
      if (event.mode) applyMode(event.mode);
      if (event.rejected) toast(event.reason || 'Mode ditolak', true);
      break;
    case 'screen:done':
      addStep(event.stopped ? 'Tugas dihentikan' : 'Tugas selesai', event.stopped ? 'err' : 'ok');
      state.card = null;
      break;
    case 'screen:transcript':
      log(`Suara: ${event.text || ''}`, 'ok');
      break;
    default:
      break;
  }
}

function bindEvents() {
  for (const button of document.querySelectorAll('#screen-modes button')) {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  }
  $('live-toggle')?.addEventListener('click', () => (state.live ? stopLive('manual') : startLive()));
  $('screen-live-chip')?.addEventListener('click', () => (state.live ? stopLive('manual') : startLive()));
  $('voice-chip')?.addEventListener('click', toggleVoice);
  $('live-stop')?.addEventListener('click', async () => {
    try {
      await api('/api/screen/stop', { method: 'POST', body: JSON.stringify({ reason: 'ui' }) });
    } catch (err) {
      toast(err.message, true);
    }
    stopLive('stopped');
  });

  let lastEsc = 0;
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const at = Date.now();
    if (at - lastEsc <= 1000) {
      lastEsc = 0;
      api('/api/screen/stop', { method: 'POST', body: JSON.stringify({ reason: 'esc-esc' }) }).catch(() => {});
      stopLive('stopped');
      toast('Emergency stop aktif', true);
      return;
    }
    lastEsc = at;
  });

  const attach = () => {
    const source = window.exelynEvents;
    if (!source) { setTimeout(attach, 400); return; }
    source.addEventListener('screen', (message) => {
      try { handleEvent(JSON.parse(message.data)); } catch {}
    });
  };
  attach();

  window.addEventListener('exelyn:artifact', (event) => {
    if (event.detail?.tab === 'live') refresh();
  });
}

async function refresh() {
  try {
    const data = await api('/api/screen/status');
    if (data.session?.mode) applyMode(data.session.mode);
    else if (data.config?.mode) applyMode(data.config.mode);
    if (data.session?.frame) {
      state.frame = data.session.frame;
      meta(`Frame #${data.session.frame.seq || 0} · ${formatBytes(data.session.frame.bytes)}`);
    }
    if (data.adapter) {
      state.adapter = data.adapter;
      const unavailable = data.adapter.available === false;
      for (const button of document.querySelectorAll('#screen-modes button')) {
        if (button.dataset.mode === 'background' || button.dataset.mode === 'drive') {
          button.classList.toggle('unavailable', unavailable);
          button.title = unavailable
            ? `${modeLabel(button.dataset.mode)} butuh akses layar lokal; gunakan Guide atau Dry-Run di server ini.`
            : `${modeLabel(button.dataset.mode)}: ${button.dataset.mode === 'background' ? 'bekerja di dalam aplikasi target' : 'kendalikan mouse dan keyboard'}.`;
        }
      }
      if (unavailable && !state.adapterWarned) {
        state.adapterWarned = true;
        log(`Adapter ${data.adapter.id}: kontrol input tidak tersedia`, 'guide');
      }
    }
  } catch {}
}

bindEvents();
refresh();
setInterval(() => {
  if (!document.hidden) refresh();
}, 20000);

window.exelynScreen = {
  run,
  isLive: () => state.live,
  setMode,
  stop: () => stopLive('manual'),
  refresh,
  handleEvent,
};
