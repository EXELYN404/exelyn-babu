'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');
const { state } = require('./config');
const prefilter = require('./prefilter');
const policy = require('./policy');
const tasks = require('./tasks');
const awareness = require('./awareness');
const chat = require('./chat');
const notify = require('./notify');
const executors = require('./executors');
const vnPipeline = require('./vn/pipeline');
const scheduler = require('./vn/scheduler');
const { createDiscovery } = require('./sync/discovery');
const { createPeer } = require('./sync/peer');
const routing = require('./sync/routing');

const runtime = {
  started: false,
  timers: [],
  watcher: null,
  discovery: null,
  peer: null,
  broadcast: null,
  pidFile: path.join(state.dir, 'daemon.pid'),
  pendingFiles: new Map(),
  lastNotificationIds: new Set(),
  lastMorning: '',
};

function emit(event, payload) {
  if (typeof runtime.broadcast === 'function') {
    try { runtime.broadcast(event, payload); } catch {}
  }
}

function rememberNotification(event) {
  const list = store.getState('events:notifications', []);
  const items = Array.isArray(list) ? list : [];
  items.push({ at: Date.now(), app: event.app || '', title: event.title || '', body: String(event.body || '').slice(0, 240), urgency: event.urgency || 'LOW' });
  store.setState('events:notifications', items.slice(-60));
}

function eventKind(event) {
  if (event.type === 'schedule') return 'morning_brief';
  if (event.type === 'file' && /\.log$/i.test(event.path || '')) return 'analyze_logs';
  if (event.type === 'notification') return 'summarize';
  if (event.type === 'clipboard') return 'research';
  return 'summarize';
}

async function ingest(event) {
  const verdict = prefilter.evaluate(event);
  emit('autonomy:event', { event, verdict });
  if (event.type === 'notification') rememberNotification(event);
  if (!verdict.pass) return { ok: true, skipped: verdict.reason };

  const kind = eventKind(event);
  const zone = policy.classify({ kind }).zone === 'GREEN' ? verdict.zone : policy.classify({ kind }).zone;
  const title = event.title || event.label || (event.path ? `Perubahan ${path.basename(event.path)}` : 'Tugas otonom');
  const task = tasks.create({
    title: String(title).slice(0, 120),
    zone,
    payload: { kind, event, instruction: event.body || event.text || '' },
  });
  emit('autonomy:task', tasks.summarize(task));
  return runTask(task);
}

async function runTask(task, options = {}) {
  if (!task) return { ok: false };
  const fresh = store.getTask(task.id);
  if (!fresh) return { ok: false };
  if (fresh.status === tasks.STATUS.PAUSED_APPROVAL && !options.approved) return { ok: false, pending: true };

  if (fresh.zone === 'RED' && !options.approved) {
    tasks.pause(fresh.id, 'menunggu persetujuan');
    await chat.agent({
      text: `Aku butuh izin untuk: ${fresh.title}.\n${fresh.payload?.event?.body || fresh.payload?.instruction || ''}`.trim(),
      urgency: 'HIGH',
      zone: 'RED',
      taskId: fresh.id,
      quickActions: policy.quickActions('RED', fresh.id),
      meta: { reason: 'butuh persetujuan' },
    });
    return { ok: false, pending: true };
  }

  const target = fresh.payload?.delegated ? null : routing.chooseTarget(fresh.payload?.kind);
  if (target && routing.shouldDelegate(fresh.payload?.kind, target) && runtime.peer) {
    tasks.start(fresh.id);
    const sent = runtime.peer.sendTo(target.id, 'task', { task: { ...fresh, device: target.id } });
    if (sent) {
      tasks.update(fresh.id, { device: target.id });
      return { ok: true, delegated: target.id };
    }
  }

  tasks.start(fresh.id);
  try {
    const result = await executors.execute(fresh);
    if (!result.ok) {
      tasks.fail(fresh.id, result.summary);
      await chat.agent({ text: result.summary, urgency: 'MEDIUM', zone: 'GREEN', taskId: fresh.id, notify: true });
      return result;
    }
    tasks.complete(fresh.id, { summary: result.summary });
    const zone = fresh.zone || 'GREEN';
    await chat.agent({
      text: result.summary,
      urgency: fresh.payload?.event?.urgency || (zone === 'YELLOW' ? 'MEDIUM' : 'LOW'),
      zone,
      taskId: fresh.id,
      quickActions: policy.quickActions(zone, fresh.id),
      voice: zone === 'GREEN',
      meta: { kind: fresh.payload?.kind },
    });
    return result;
  } catch (err) {
    if (tasks.isRetryable(err)) {
      const delay = tasks.retryDelay(fresh.attempts);
      tasks.update(fresh.id, { status: tasks.STATUS.PENDING, error: err.message });
      scheduleRetry(fresh.id, delay);
      return { ok: false, retryIn: delay, error: err.message };
    }
    tasks.fail(fresh.id, err.message);
    await chat.agent({ text: `Tugas "${fresh.title}" gagal: ${err.message.slice(0, 160)}`, urgency: 'MEDIUM', zone: 'GREEN', taskId: fresh.id });
    return { ok: false, error: err.message };
  }
}

function scheduleRetry(taskId, delay) {
  const timer = setTimeout(() => {
    const task = store.getTask(taskId);
    if (task && task.status === tasks.STATUS.PENDING) runTask(task).catch(() => {});
  }, delay);
  if (timer.unref) timer.unref();
  runtime.timers.push(timer);
}

function startFileWatcher() {
  if (runtime.watcher) return;
  try {
    runtime.watcher = fs.watch(state.workspace, { recursive: true }, (eventType, filename) => {
      if (!filename) return;
      const file = path.join(state.workspace, filename);
      if (prefilter.isIgnoredPath(file)) return;
      runtime.pendingFiles.set(file, eventType);
    });
    runtime.watcher.on('error', () => {});
  } catch {
    runtime.watcher = null;
  }
}

function flushFileEvents() {
  if (!runtime.pendingFiles.size) return;
  const entries = [...runtime.pendingFiles.entries()].slice(0, 10);
  runtime.pendingFiles.clear();
  for (const [file, action] of entries) {
    ingest({ type: 'file', path: file, action }).catch(() => {});
  }
}

async function pollNotifications() {
  if (state.platform !== 'android') return;
  const { execFile } = require('child_process');
  execFile('termux-notification-list', [], { timeout: 8000 }, (err, stdout) => {
    if (err) return;
    let list;
    try { list = JSON.parse(stdout); } catch { return; }
    for (const item of list.slice(0, 20)) {
      const key = `${item.id || item.packageName}-${item.when || ''}`;
      if (runtime.lastNotificationIds.has(key)) continue;
      runtime.lastNotificationIds.add(key);
      if (runtime.lastNotificationIds.size > 200) runtime.lastNotificationIds = new Set([...runtime.lastNotificationIds].slice(-100));
      ingest({ type: 'notification', app: item.title || item.packageName, title: item.title, body: item.content, meta: { package: item.packageName } }).catch(() => {});
    }
  });
}

async function processScheduledVn() {
  for (const entry of scheduler.due()) {
    try {
      const vn = await vnPipeline.createVoiceNote(entry.text);
      await chat.agent({
        text: entry.text,
        kind: 'voice_note',
        vn,
        zone: 'GREEN',
        urgency: 'LOW',
        sessionId: entry.sessionId,
        title: entry.title,
        voice: false,
        notify: true,
      });
    } catch (err) {
      await chat.agent({
        text: `VN terjadwal gagal dibuat: ${err?.message || String(err)}`,
        zone: 'GREEN',
        urgency: 'MEDIUM',
        sessionId: entry.sessionId,
        notify: true,
      });
    }
    scheduler.remove(entry.id);
  }
}

async function tick() {
  await processScheduledVn();
  const aware = await awareness.detect(true);
  emit('autonomy:awareness', aware);
  if (!aware.allowProactive) return;
  const hour = new Date().getHours();
  const today = new Date().toDateString();
  if (hour === 7 && runtime.lastMorning !== today) {
    runtime.lastMorning = today;
    const task = tasks.create({ title: 'Morning brief', zone: 'GREEN', payload: { kind: 'morning_brief' } });
    runTask(task).catch(() => {});
    return;
  }
  if (Math.random() < 0.25) {
    const open = store.listTasks({ status: ['RUNNING', 'PAUSED_APPROVAL'], limit: 3 });
    if (open.length) return;
    const last = store.getState('proactive:last', 0);
    if (Date.now() - Number(last) < aware.intervalMs) return;
    store.setState('proactive:last', Date.now());
    const text = await executors.llm('Tulis sapaan proaktif singkat (maks 1 kalimat) yang menanyakan apakah ada yang bisa dibantu, nada hangat, bahasa Indonesia.');
    await chat.agent({
      text: text || 'Hai, aku di sini kalau ada yang mau dikerjakan atau sekadar mau ngobrol.',
      urgency: 'LOW',
      zone: 'GREEN',
      voice: true,
      meta: { proactive: true },
    });
  }
}

function startScheduler() {
  const timer = setInterval(() => {
    tick().catch(() => {});
    flushFileEvents();
  }, state.scheduleTickMs);
  if (timer.unref) timer.unref();
  runtime.timers.push(timer);

  const files = setInterval(flushFileEvents, 1500);
  if (files.unref) files.unref();
  runtime.timers.push(files);

  if (state.platform === 'android') {
    const poll = setInterval(pollNotifications, 30_000);
    if (poll.unref) poll.unref();
    runtime.timers.push(poll);
  }
}

function startSync() {
  const id = state.deviceName;
  const caps = routing.capabilities();
  runtime.discovery = createDiscovery({ id, caps, peerPort: state.syncPort, onPeer: (peer) => {
    store.upsertDevice({ ...peer, paired: true });
    if (runtime.peer) runtime.peer.connect(peer);
  } });
  runtime.peer = createPeer({
    id,
    caps,
    onPeer: (peer) => store.upsertDevice({ ...peer, paired: true }),
    onConnect: () => flushOutbox(),
    onMessage: handlePeerMessage,
  });
  runtime.discovery.start();
  try { runtime.peer.start(); } catch {}
}

async function handlePeerMessage(message, peer) {
  if (message.type === 'chat') {
    const stored = store.insertMessage({ ...message.payload, id: message.payload?.id || store.newId('msg'), sourceDevice: peer.name || peer.id });
    emit('chat', chat.publicMessage(stored));
    return;
  }
  if (message.type === 'task') {
    const incoming = message.payload.task;
    const task = tasks.create({ ...incoming, id: incoming.id, device: peer.id, payload: { ...(incoming.payload || {}), delegated: true } });
    const result = await runTask(task, { approved: true });
    runtime.peer?.sendTo(peer.id, 'task_result', { taskId: task.id, result });
    return;
  }
  if (message.type === 'task_result') {
    const task = store.getTask(message.payload?.taskId);
    if (task && message.payload?.result?.ok) tasks.complete(task.id, message.payload.result);
    return;
  }
  if (message.type === 'state') {
    const task = store.getTask(message.payload?.taskId);
    if (task) tasks.update(task.id, { status: message.payload.status, result: message.payload.result || task.result });
  }
}

function flushOutbox() {
  if (!runtime.peer) return 0;
  const pending = store.pendingOutbox(20);
  let sent = 0;
  for (const item of pending) {
    if (item.target) {
      if (runtime.peer.sendTo(item.target, item.kind, item.payload)) { store.markOutboxSent(item.id); sent += 1; }
    } else if (runtime.peer.broadcast(item.kind, item.payload)) {
      store.markOutboxSent(item.id);
      sent += 1;
    }
  }
  return sent;
}

function acquirePid() {
  try {
    if (fs.existsSync(runtime.pidFile)) {
      const pid = Number(fs.readFileSync(runtime.pidFile, 'utf8'));
      if (pid && pid !== process.pid) {
        try { process.kill(pid, 0); return false; } catch {}
      }
    }
    fs.mkdirSync(state.dir, { recursive: true });
    fs.writeFileSync(runtime.pidFile, String(process.pid));
    return true;
  } catch {
    return true;
  }
}

async function start(options = {}) {
  if (runtime.started) return status();
  await store.init();
  if (!acquirePid()) return { ...status(), alreadyRunning: true };
  runtime.broadcast = options.broadcast || null;
  notify.setBroadcaster(runtime.broadcast);
  chat.configure({
    broadcast: runtime.broadcast,
    mirror: options.mirror,
    executeTask: async (task) => runTask(task, { approved: true }),
    awareness: () => awareness.detect(),
    sync: (message) => {
      if (!runtime.peer) return;
      const sent = runtime.peer.broadcast('chat', message);
      if (!sent) store.enqueue('chat', message, null);
    },
    deliveryMode: async (text, context) => {
      if (!context?.awareness?.allowVoice) return 'TEXT';
      if (Math.random() > 0.5) return null;
      const answer = await executors.llm(`Pilih cara menyampaikan pesan berikut: VOICE_NOTE (santai, personal, singkat) atau TEXT (butuh detail/angka). Jawab satu kata saja.\nPesan: ${text.slice(0, 400)}`);
      return /VOICE/i.test(answer || '') ? 'VOICE_NOTE' : /TEXT/i.test(answer || '') ? 'TEXT' : null;
    },
  });
  tasks.resumePending().forEach((task) => {
    if (task.status === tasks.STATUS.PENDING) scheduleRetry(task.id, 2000);
  });
  startFileWatcher();
  startScheduler();
  startSync();
  runtime.started = true;
  emit('autonomy:status', status());
  return status();
}

function stop() {
  for (const timer of runtime.timers) { try { clearInterval(timer); clearTimeout(timer); } catch {} }
  runtime.timers = [];
  if (runtime.watcher) { try { runtime.watcher.close(); } catch {} runtime.watcher = null; }
  if (runtime.discovery) { try { runtime.discovery.stop(); } catch {} runtime.discovery = null; }
  if (runtime.peer) { try { runtime.peer.close(); } catch {} runtime.peer = null; }
  try { fs.unlinkSync(runtime.pidFile); } catch {}
  store.flush();
  runtime.started = false;
  return { ok: true };
}

function status() {
  const open = store.listTasks({ status: ['PENDING', 'RUNNING', 'PAUSED_APPROVAL'], limit: 20 });
  return {
    enabled: state.enabled,
    started: runtime.started,
    platform: state.platform,
    device: state.deviceName,
    tasks: open.map(tasks.summarize),
    pending: store.pendingOutbox(50).length,
    devices: routing.summarizeDevices(),
    vn: store.getState('vn:last', null),
    sync: { port: state.syncPort, discoveryPort: state.discoveryPort, peers: runtime.peer ? runtime.peer.clients.size : 0 },
  };
}

async function handleUserMessage(text, options = {}) {
  const result = await chat.replyToMessage(text, options);
  const command = /^\/(\w+)\s*(.*)$/.exec(String(text || '').trim());
  if (command) {
    const [, name, rest] = command;
    const map = { brief: 'morning_brief', logs: 'analyze_logs', rapikan: 'tidy_files', riset: 'research' };
    const kind = map[name];
    if (kind) {
      const task = tasks.create({ title: `${name}: ${rest || 'manual'}`, zone: policy.classify({ kind }).zone, payload: { kind, instruction: rest } });
      await runTask(task);
    }
  }
  return result;
}

module.exports = { start, stop, status, ingest, runTask, handleUserMessage, handlePeerMessage, flushOutbox, runtime, tick };
