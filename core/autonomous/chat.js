'use strict';

const store = require('./store');
const tasks = require('./tasks');
const policy = require('./policy');
const notify = require('./notify');
const vnPipeline = require('./vn/pipeline');
const intent = require('./vn/intent');
const scheduler = require('./vn/scheduler');
const { state } = require('./config');

const deps = {
  broadcast: null,
  mirror: null,
  llm: null,
  executeTask: null,
  awareness: null,
  sync: null,
  deliveryMode: null,
};

function configure(patch = {}) {
  Object.assign(deps, patch);
}

function mirror(message) {
  if (typeof deps.mirror !== 'function') return null;
  try { return deps.mirror(message) || null; } catch { return null; }
}

function broadcast(message) {
  if (typeof deps.broadcast !== 'function') return;
  try { deps.broadcast('chat', message); } catch {}
}

async function post(input) {
  const message = store.insertMessage({
    id: input.id,
    sessionId: input.sessionId || null,
    sender: input.sender || 'AGENT',
    content: String(input.content || ''),
    urgency: input.urgency || 'LOW',
    zone: input.zone || null,
    taskId: input.taskId || null,
    sourceDevice: input.sourceDevice || state.deviceName,
    kind: input.kind || 'text',
    vnId: input.vnId || null,
    quickActions: input.quickActions || [],
    meta: input.meta || {},
    createdAt: input.createdAt || Date.now(),
  });
  const mirrored = mirror(publicMessage(message));
  if (mirrored && !message.sessionId) {
    message.sessionId = mirrored;
    store.setMessageSession(message.id, mirrored);
  }
  const view = publicMessage(message);
  broadcast(view);
  if (typeof deps.sync === 'function') {
    try { deps.sync(view); } catch {}
  }
  if (input.notify !== false && message.sender !== 'USER') {
    await notify.send({
      id: message.id,
      title: input.title || 'EXELYN',
      body: message.kind === 'voice_note' ? `🎤 Pesan suara (${formatDuration(input.vn?.durationMs || 0)})` : message.content,
      urgency: message.urgency,
      actions: message.quickActions,
      reply: true,
    }, callbackBase());
  }
  store.markDelivered(message.id);
  return view;
}

function callbackBase() {
  return { base: `http://127.0.0.1:${state.webPort}`, token: require('./config').webToken() };
}

function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function publicMessage(message) {
  const vn = message.vnId ? store.getVn(message.vnId) : null;
  return {
    id: message.id,
    sessionId: message.sessionId,
    sender: message.sender,
    content: message.content,
    urgency: message.urgency,
    zone: message.zone,
    taskId: message.taskId,
    sourceDevice: message.sourceDevice,
    kind: message.kind,
    vn: vn ? vnPipeline.publicVoiceNote(vn) : null,
    quickActions: message.quickActions,
    meta: message.meta,
    createdAt: message.createdAt,
  };
}

async function agent(options = {}) {
  const urgency = options.urgency || 'LOW';
  const zone = options.zone || 'GREEN';
  let kind = options.kind || 'text';
  let voiceNote = options.vn || null;
  let content = String(options.text || '');

  if (options.voice && kind === 'text') {
    const awareness = deps.awareness ? await deps.awareness() : null;
    let llmMode = null;
    if (typeof deps.deliveryMode === 'function') {
      try { llmMode = await deps.deliveryMode(content, { urgency, zone, awareness }); } catch {}
    }
    const decision = await vnPipeline.maybeVoiceNote(content, {
      context: { title: options.title, summary: content, kind: options.kind, urgency, zone },
      urgency,
      zone,
      awareness,
      quiet: awareness?.quiet,
      llmMode,
    });
    if (decision.mode === 'VOICE_NOTE') {
      kind = 'voice_note';
      voiceNote = decision.voiceNote;
    }
  }

  return post({
    sessionId: options.sessionId,
    sender: options.sender || 'AGENT_PROACTIVE',
    content,
    urgency,
    zone,
    taskId: options.taskId,
    kind,
    vnId: voiceNote?.id,
    quickActions: options.quickActions || policy.quickActions(zone, options.taskId),
    meta: { ...(options.meta || {}), deliveryMode: kind === 'voice_note' ? 'VOICE_NOTE' : 'TEXT', vn: voiceNote ? vnPipeline.publicVoiceNote(voiceNote) : null },
    notify: options.notify,
    title: options.title,
  });
}

async function user(options = {}) {
  const message = store.insertMessage({
    sessionId: options.sessionId,
    sender: 'USER',
    content: String(options.text || ''),
    urgency: 'LOW',
    sourceDevice: options.sourceDevice || state.deviceName,
    meta: { source: options.source || 'chat', replyTo: options.messageId || null },
  });
  mirror(message);
  broadcast(publicMessage(message));
  return publicMessage(message);
}

const AFFIRM = /^(ya|y|ok|oke|setuju|lanjut|gas|boleh|silakan|approve|yes|do it)\b/i;
const DENY = /^(tidak|nggak|gak|jangan|batal|tolak|no|cancel|stop)\b/i;

async function quickAction(action, taskId) {
  if (!taskId) return { ok: false, error: 'taskId wajib' };
  const task = store.getTask(taskId);
  if (!task) return { ok: false, error: 'tugas tidak ditemukan' };
  if (action === 'undo') {
    const result = tasks.rollback(taskId);
    await agent({
      text: result.ok ? 'Sudah kubatalkan dan kukembalikan ke kondisi sebelumnya.' : `Gagal membatalkan: ${result.error}`,
      urgency: 'MEDIUM',
      zone: 'GREEN',
      taskId,
      notify: true,
    });
    return result;
  }
  if (action === 'approve') {
    tasks.approve(taskId);
    if (typeof deps.executeTask === 'function') {
      const result = await deps.executeTask(task);
      return { ok: true, result };
    }
    return { ok: true };
  }
  if (action === 'reject') {
    tasks.reject(taskId);
    await agent({ text: 'Oke, tidak kujalankan. Kalau mau diubah, bilang saja.', urgency: 'LOW', zone: 'GREEN', taskId });
    return { ok: true };
  }
  return { ok: false, error: `aksi tidak dikenal: ${action}` };
}

async function handleIntent(text, options = {}) {
  const parsed = intent.parse(text);
  if (!parsed.voice) return { handled: false };
  if (parsed.scheduled && parsed.at) {
    let entry;
    try {
      entry = scheduler.schedule({ text: parsed.body, at: parsed.at, sessionId: options.sessionId });
    } catch (err) {
      const message = await agent({ text: `Jadwal VN gagal dibuat: ${err?.message || String(err)}`, urgency: 'LOW', zone: 'GREEN', sessionId: options.sessionId, notify: false });
      return { handled: true, error: err.message, message };
    }
    const message = await agent({
      text: `Siap. VN akan kukirim pukul ${intent.formatAt(entry.at)}.`,
      urgency: 'LOW',
      zone: 'GREEN',
      sessionId: options.sessionId,
      notify: true,
    });
    return { handled: true, scheduled: entry, message };
  }

  let answer = null;
  if (deps.llm) {
    const prompt = parsed.body
      ? `Tulis naskah voice note singkat (maksimal 2 kalimat, bahasa Indonesia, tanpa markdown) untuk: ${parsed.body}`
      : 'Tulis sapaan voice note singkat (maksimal 2 kalimat, bahasa Indonesia, hangat, tanpa markdown).';
    try {
      const result = await deps.llm.chat([
        { role: 'system', content: 'Kamu EXELYN. Tulis naskah yang enak didengar, bukan daftar.' },
        { role: 'user', content: prompt },
      ], { role: 'chatter' });
      answer = String(result?.content || result?.text || '').trim();
    } catch {}
  }
  if (!answer) answer = parsed.body || 'Halo, ini EXELYN. Ada yang bisa kubantu?';

  try {
    const vn = await vnPipeline.createVoiceNote(answer);
    const message = await agent({
      text: answer,
      kind: 'voice_note',
      vn,
      zone: 'GREEN',
      urgency: 'LOW',
      sessionId: options.sessionId,
      notify: true,
      voice: false,
    });
    return { handled: true, message, vn };
  } catch (err) {
    const message = await agent({
      text: `Maaf, VN gagal dibuat: ${err?.message || String(err)}`,
      urgency: 'LOW',
      zone: 'GREEN',
      sessionId: options.sessionId,
      notify: true,
    });
    return { handled: true, error: err.message, message };
  }
}

async function replyToMessage(text, options = {}) {
  const voice = await handleIntent(text, { sessionId: options.sessionId });
  if (voice.handled) {
    return { ok: true, answer: voice.message.content, handled: true, message: voice.message, scheduled: voice.scheduled || null, error: voice.error || null };
  }
  const source = store.getMessage(options.messageId || '');
  const taskId = source?.taskId || options.taskId;
  const task = taskId ? store.getTask(taskId) : null;
  await user({ text, source: 'notification', messageId: options.messageId, sessionId: task?.sessionId || options.sessionId });

  if (task && task.status === tasks.STATUS.PAUSED_APPROVAL) {
    if (AFFIRM.test(text.trim())) {
      tasks.approve(task.id);
      const result = typeof deps.executeTask === 'function' ? await deps.executeTask(task) : { ok: true };
      await agent({ text: 'Siap, kujalankan sekarang.', urgency: 'MEDIUM', zone: 'GREEN', taskId: task.id, notify: true });
      return { ok: true, approved: true, result };
    }
    if (DENY.test(text.trim())) {
      tasks.reject(task.id);
      await agent({ text: 'Baik, tidak kujalankan.', urgency: 'LOW', zone: 'GREEN', taskId: task.id });
      return { ok: true, rejected: true };
    }
    tasks.update(task.id, { payload: { ...task.payload, instruction: `${task.payload?.instruction || ''}\n${text}`.trim() } });
  }

  const context = store.listMessages({ sessionId: task?.sessionId || null, limit: 12 });
  const messages = [
    { role: 'system', content: 'Kamu EXELYN, asisten pribadi yang hangat dan ringkas. Balas dalam bahasa pengguna, maksimal 3 kalimat, tanpa markdown berlebihan.' },
    ...context.map((item) => ({ role: item.sender === 'USER' ? 'user' : 'assistant', content: item.content })),
    { role: 'user', content: text },
  ];
  let answer;
  try {
    const llm = deps.llm || require('../../provider/router');
    const result = await llm.chat(messages, { role: 'chatter' });
    answer = String(result?.content || result?.text || '').trim();
  } catch (err) {
    answer = `Aku mencatat pesanmu. (model belum bisa dihubungi: ${err.message.slice(0, 80)})`;
  }
  if (!answer) answer = 'Aku mencatat pesanmu dan akan menindaklanjutinya.';
  await agent({ text: answer, urgency: 'LOW', zone: 'GREEN', taskId: task?.id, notify: false });
  return { ok: true, answer };
}

module.exports = { configure, post, agent, user, quickAction, replyToMessage, handleIntent, publicMessage, formatDuration, deps };
