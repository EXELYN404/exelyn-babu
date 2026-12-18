'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');
const grammar = require('./grammar');
const actions = require('./actions');
const safety = require('./safety');
const modes = require('./modes');
const voice = require('./voice');
const audit = require('./audit');
const { FrameGate } = require('./frame_gate');
const { state: config } = require('./config');

const ESC_WINDOW_MS = 1000;
const MAX_HISTORY = 200;

function now() {
  return Date.now();
}

const ACTION_WORDS = /\b(?:buka|open|browse|kunjungi|cari|search|telusuri|klik|click|ketik|type|tulis|gulir|scroll|tekan|press|jeda|pause|lanjut|resume|putar|mainkan|play|stop|hentikan|berhenti|mute|bisu|volume|suara|fullscreen|layar penuh|tab|zoom|fokus|focus|maju|mundur|pilih|select|isi|fill|kirim|send|login|masuk|unduh|download|tutup|close|geser|drag|pindah|move|tunggu|wait|jalankan|run|rekam|record|screenshot|tangkap|hapus|delete|remove)\b/i;
const URLISH = /(?:https?:\/\/|www\.|[a-z0-9-]+\.(?:com|id|org|net|io|dev|co|app)\b)/i;

function looksLikeAction(text) {
  return URLISH.test(text) || ACTION_WORDS.test(text);
}

function localHints(text) {
  const hints = grammar.nearest(text);
  return hints.length ? hints.join(' · ') : 'buka youtube.com · cari berita hari ini · gulir bawah';
}

function friendlyError(err, text = '') {
  const message = String(err?.message || err || '').trim();
  const quoted = text ? `"${text}"` : 'perintah ini';
  if (err?.code === 'NATIVE_UNSUPPORTED' || /native tool calls|no active model provider|provider .*unknown/i.test(message)) {
    return `${quoted} belum cocok dengan aksi lokal, dan model planner tidak aktif. Yang bisa saya jalankan langsung: ${localHints(text)}.`;
  }
  if (err?.code === 'EMPTY_PLAN') {
    return `Model tidak menghasilkan aksi untuk ${quoted}. Yang bisa saya jalankan langsung: ${localHints(text)}.`;
  }
  if (/HTTP 40[13]|unauthorized|invalid api key/i.test(message)) {
    return 'Model planner menolak permintaan. Periksa API key dan model di Pengaturan.';
  }
  return message || 'Perencanaan gagal.';
}

class ScreenSession extends EventEmitter {
  constructor(options = {}) {
    super();
    this.id = options.id || crypto.randomBytes(6).toString('hex');
    this.planner = options.planner || null;
    this.adapter = options.adapter || null;
    this.mode = modes.resolve(options.mode || config.mode).id;
    this.status = 'idle';
    this.gate = new FrameGate({ intervalMs: config.frameIntervalMs, maxBytes: config.frameMaxBytes });
    this.frame = null;
    this.frameCount = 0;
    this.history = [];
    this.queue = Promise.resolve();
    this.paused = null;
    this.confirmation = null;
    this.lastEsc = null;
    this.stopped = false;
    this.takeover = false;
    this.createdAt = now();
    this.updatedAt = now();
    this.abort = null;
    this.goal = '';
    this.fastChecks = String(process.env.EXELYN_SCREEN_FAST_CHECK || '1') !== '0';
    this.maxActions = Math.max(1, Math.min(60, Number(process.env.EXELYN_SCREEN_MAX_ACTIONS) || 24));
  }

  emitEvent(type, payload = {}) {
    const event = { type, sessionId: this.id, at: now(), ...payload };
    this.updatedAt = event.at;
    this.emit('event', event);
    return event;
  }

  setMode(value) {
    const next = modes.resolve(value, this.mode);
    if (this.status === 'executing' && next.id !== 'dry-run' && next.id !== this.mode) {
      this.emitEvent('screen:mode', { mode: this.mode, requested: next.id, rejected: true, reason: 'Hentikan tugas berjalan sebelum mengganti mode.' });
      return { ok: false, mode: this.mode, error: 'Hentikan tugas berjalan sebelum mengganti mode.' };
    }
    this.mode = next.id;
    this.emitEvent('screen:mode', { mode: this.mode, label: next.label });
    audit.write({ type: 'mode', session: this.id, mode: this.mode });
    return { ok: true, mode: this.mode, capabilities: next };
  }

  pushFrame(buffer, meta = {}) {
    if (!buffer || !buffer.length) return { ok: false, error: 'Frame kosong.' };
    const verdict = this.gate.evaluate(buffer, meta);
    if (!verdict.emit) return { ok: true, emitted: false, reason: verdict.reason };
    this.frameCount += 1;
    const mime = meta.mime || 'image/png';
    const frame = {
      seq: verdict.seq,
      at: verdict.at,
      hash: verdict.hash,
      bytes: verdict.bytes,
      mime,
      changed: verdict.changed,
      width: Number(meta.width) || null,
      height: Number(meta.height) || null,
      target: meta.target || null,
      dataUrl: verdict.bytes <= 1.6 * 1024 * 1024 ? `data:${mime};base64,${buffer.toString('base64')}` : null,
    };
    this.frame = frame;
    this.emitEvent('screen:frame', frame);
    return { ok: true, emitted: true, frame: { seq: frame.seq, at: frame.at, hash: frame.hash, bytes: frame.bytes, changed: frame.changed } };
  }

  context(extra = {}) {
    const target = this.frame?.target || {};
    return {
      app: target.app || null,
      title: target.title || null,
      url: target.url || null,
      width: this.frame?.width || null,
      height: this.frame?.height || null,
      mode: this.mode,
      frameChanged: Boolean(this.frame?.changed),
      lastResult: this.history.length ? this.history[this.history.length - 1].summary : null,
      ...extra,
    };
  }

  async instruction(input, meta = {}) {
    const text = String(input || '').trim();
    if (!text) return { ok: false, error: 'Perintah kosong.' };
    if (this.status === 'executing') return { ok: false, error: 'Tugas sebelumnya masih berjalan.' };
    this.stopped = false;
    this.takeover = false;
    this.goal = text;
    const parsed = grammar.parse(text);
    if (parsed.matched) {
      this.emitEvent('screen:command', { source: 'grammar', rule: parsed.rule, text, latency: 'instant' });
      const result = await this.execute(parsed.action, { source: 'grammar' });
      return { ok: result.ok !== false, source: 'grammar', action: parsed.action, describe: actions.describe(parsed.action), result };
    }
    if (!looksLikeAction(text)) return this.localOnly(text, 'tidak berisi aksi layar yang bisa saya jalankan');
    if (!this.planner) return this.localOnly(text);
    if (typeof this.planner.available === 'function' && !this.planner.available()) return this.localOnly(text);
    return this.plan(text, meta);
  }

  localOnly(text, reason = '') {
    const prefix = reason ? `"${text}" ${reason}.` : `"${text}" belum cocok dengan aksi lokal.`;
    const message = `${prefix} Yang bisa saya jalankan langsung: ${localHints(text)}.`;
    this.emitEvent('screen:error', { message, code: 'LOCAL_ONLY' });
    return { ok: false, error: message, code: 'LOCAL_ONLY' };
  }

  async plan(text, meta = {}) {
    this.status = 'planning';
    this.abort = new AbortController();
    this.emitEvent('screen:plan', { text, mode: this.mode, source: 'planner' });
    audit.write({ type: 'plan', session: this.id, text: text.slice(0, 240), mode: this.mode });
    let executed = 0;
    let rejected = 0;
    let blocked = 0;
    let failed = 0;
    try {
      const result = await this.planner.planStream({
        instruction: text,
        context: this.context(meta.context || {}),
        signal: this.abort.signal,
        onDelta: (delta) => this.emitEvent('screen:delta', { delta: String(delta).slice(0, 400) }),
        onAction: (action) => {
          if (executed >= this.maxActions) return;
          executed += 1;
          this.queue = this.queue
            .then(() => this.execute(action, { source: 'planner', index: executed }))
            .then((outcome) => {
              if (outcome?.rejected) rejected += 1;
              else if (outcome?.blocked) blocked += 1;
              else if (outcome?.ok === false) failed += 1;
            })
            .catch((err) => {
              failed += 1;
              this.emitEvent('screen:error', { message: err.message });
            });
        },
      });
      await this.queue;
      this.status = this.stopped ? 'stopped' : 'idle';
      const ok = !rejected && !blocked && !failed;
      this.emitEvent('screen:done', { actions: executed, stopped: this.stopped, planned: result.actions, rejected, blocked, failed });
      return { ok, source: 'planner', actions: executed, rejected, blocked, failed };
    } catch (err) {
      this.status = 'idle';
      const message = friendlyError(err, text);
      this.emitEvent('screen:error', { message, code: err?.code || null });
      return { ok: false, error: message, code: err?.code || null };
    } finally {
      this.abort = null;
    }
  }

  async fastCheck(kind, action) {
    if (!this.fastChecks || !this.planner || typeof this.planner.decide !== 'function') return null;
    try {
      const verdict = await this.planner.decide({
        kind,
        action,
        question: kind === 'risk' ? 'Is the next action safe, does it need confirmation, or is it blocked?' : 'Is the goal complete on the visible screen?',
        context: this.context(),
      });
      this.emitEvent('screen:decision', { kind, ...verdict });
      return verdict;
    } catch (err) {
      this.emitEvent('screen:decision', { kind, error: err.message });
      return null;
    }
  }

  async execute(rawAction, meta = {}) {
    let action;
    try {
      action = actions.normalize(rawAction);
    } catch (err) {
      this.emitEvent('screen:error', { message: err.message, raw: rawAction });
      return { ok: false, error: err.message };
    }
    if (this.stopped) return { ok: false, stopped: true };
    if (action.kind === 'stop') {
      this.emergencyStop('command');
      return { ok: true, stopped: true };
    }
    if (action.kind === 'mode') {
      return this.setMode(action.mode);
    }

    const mode = modes.resolve(this.mode);
    const describe = actions.describe(action);
    this.status = 'executing';
    this.emitEvent('screen:action', { action, describe, mode: mode.id, phase: 'start', source: meta.source || 'planner' });

    const verdict = safety.gate(action, this.context({ text: action.text, goal: this.goal, confirmed: Boolean(meta.confirmed) }));
    if (verdict.decision === 'block') {
      this.record(action, { ok: false, blocked: true, summary: verdict.reason });
      this.emitEvent('screen:blocked', { action, describe, reason: verdict.reason, category: verdict.category });
      this.status = 'idle';
      return { ok: false, blocked: true, reason: verdict.reason };
    }
    if (verdict.decision === 'confirm' && !meta.confirmed && mode.id !== 'guide') {
      this.status = 'waiting_confirm';
      this.confirmation = { id: verdict.confirmationId, action, describe, reason: verdict.reason, category: verdict.category, expiresAt: verdict.expiresAt };
      this.emitEvent('screen:confirm', {
        id: verdict.confirmationId,
        action,
        describe,
        reason: verdict.reason,
        category: verdict.category,
        expiresAt: verdict.expiresAt,
      });
      audit.write({ type: 'confirm-request', session: this.id, action, category: verdict.category });
      const approved = await this.waitForConfirmation(verdict.confirmationId);
      if (!approved) {
        this.record(action, { ok: false, rejected: true, summary: 'Ditolak pengguna' });
        this.emitEvent('screen:action', { action, describe, mode: mode.id, phase: 'done', rejected: true });
        return { ok: false, rejected: true };
      }
      return this.execute(action, { ...meta, confirmed: true });
    }

    if (mode.id === 'dry-run') {
      const summary = `Simulasi: ${describe}`;
      this.record(action, { ok: true, simulated: true, summary });
      this.emitEvent('screen:action', { action, describe, mode: mode.id, phase: 'done', simulated: true });
      this.status = this.stopped ? 'stopped' : 'idle';
      return { ok: true, simulated: true };
    }

    if (mode.id === 'guide') {
      const overlay = this.guideOverlay(action);
      this.record(action, { ok: true, guided: true, summary: `Panduan: ${describe}` });
      this.emitEvent('screen:guide', { action, describe, overlay });
      this.emitEvent('screen:action', { action, describe, mode: mode.id, phase: 'done', guided: true });
      this.status = this.stopped ? 'stopped' : 'idle';
      return { ok: true, guided: true, overlay };
    }

    if (!this.adapter || !this.adapter.caps.available) {
      const reason = 'Adapter kontrol layar tidak tersedia di perangkat ini. Gunakan mode Guide atau Dry-Run.';
      this.record(action, { ok: false, summary: reason });
      this.emitEvent('screen:error', { message: reason, action });
      this.status = 'idle';
      return { ok: false, error: reason };
    }

    if (mode.id === 'background' && !this.adapter.caps.background) {
      const reason = 'Mode Background belum tersedia di perangkat ini. Pilih Guide atau Drive.';
      this.record(action, { ok: false, summary: reason });
      this.emitEvent('screen:error', { message: reason, action });
      this.status = 'idle';
      return { ok: false, error: reason };
    }

    const risk = await this.fastCheck('risk', action);
    if (risk && risk.risk === 'blocked') {
      const reason = risk.reason || 'Model keputusan menandai aksi ini berisiko.';
      this.record(action, { ok: false, blocked: true, summary: reason });
      this.emitEvent('screen:blocked', { action, describe, reason, category: 'model' });
      this.status = 'idle';
      return { ok: false, blocked: true, reason };
    }
    if (risk && risk.risk === 'confirm' && !meta.confirmed) {
      const confirmation = safety.gate({ ...action, kind: 'send' }, this.context({ text: action.text }));
      this.status = 'waiting_confirm';
      this.confirmation = { id: confirmation.confirmationId, action, describe, reason: risk.reason || 'Butuh konfirmasi.', category: confirmation.category, expiresAt: confirmation.expiresAt };
      this.emitEvent('screen:confirm', { ...this.confirmation });
      const approved = await this.waitForConfirmation(confirmation.confirmationId);
      if (!approved) {
        this.record(action, { ok: false, rejected: true, summary: 'Ditolak pengguna' });
        return { ok: false, rejected: true };
      }
      return this.execute(action, { ...meta, confirmed: true });
    }

    try {
      const runner = mode.id === 'background' ? this.adapter.background : this.adapter.drive;
      const output = await runner.call(this.adapter, action, this.context());
      this.record(action, { ok: true, summary: describe, output: String(output || '').slice(0, 400) });
      this.emitEvent('screen:action', { action, describe, mode: mode.id, phase: 'done', output: String(output || '').slice(0, 400) });
      audit.write({ type: 'action', session: this.id, mode: mode.id, action, ok: true });
      this.status = this.stopped ? 'stopped' : 'idle';
      return { ok: true, output };
    } catch (err) {
      this.record(action, { ok: false, summary: err.message });
      this.emitEvent('screen:error', { message: err.message, action, describe });
      audit.write({ type: 'action', session: this.id, mode: mode.id, action, ok: false, error: err.message });
      this.status = 'idle';
      return { ok: false, error: err.message };
    }
  }

  guideOverlay(action) {
    if (['click', 'double_click', 'right_click', 'move'].includes(action.kind)) {
      return { kind: 'point', x: action.x, y: action.y, label: actions.describe(action) };
    }
    if (action.kind === 'drag') {
      return { kind: 'region', x: Math.min(action.fromX, action.toX), y: Math.min(action.fromY, action.toY), w: Math.abs(action.toX - action.fromX), h: Math.abs(action.toY - action.fromY), label: actions.describe(action) };
    }
    return { kind: 'hint', label: actions.describe(action) };
  }

  waitForConfirmation(id) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.paused?.id !== id) return;
        this.paused = null;
        this.confirmation = null;
        safety.reject(id);
        this.status = this.stopped ? 'stopped' : 'idle';
        this.emitEvent('screen:confirm-timeout', { id });
        resolve(false);
      }, config.confirmTtlMs);
      timer.unref?.();
      this.paused = {
        id,
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
      };
    });
  }

  confirm(id, approve) {
    if (!this.paused || this.paused.id !== id) {
      return { ok: false, error: 'Konfirmasi tidak aktif.' };
    }
    const pending = this.paused;
    this.paused = null;
    this.confirmation = null;
    const outcome = approve ? safety.approve(id) : safety.reject(id);
    if (!outcome.ok) {
      pending.resolve(false);
      return outcome;
    }
    pending.resolve(Boolean(approve));
    this.emitEvent('screen:confirm-result', { id, approved: Boolean(approve), category: outcome.category });
    audit.write({ type: 'confirm-result', session: this.id, approved: Boolean(approve), category: outcome.category });
    return { ok: true, approved: Boolean(approve) };
  }

  record(action, result) {
    this.history.push({
      at: now(),
      mode: this.mode,
      action,
      ok: result.ok !== false,
      simulated: Boolean(result.simulated),
      guided: Boolean(result.guided),
      blocked: Boolean(result.blocked),
      rejected: Boolean(result.rejected),
      summary: result.summary || actions.describe(action),
    });
    if (this.history.length > MAX_HISTORY) this.history.splice(0, this.history.length - MAX_HISTORY);
  }

  emergencyStop(reason = 'manual') {
    this.stopped = true;
    this.takeover = true;
    this.status = 'stopped';
    try { this.abort?.abort(); } catch {}
    if (this.paused) {
      const pending = this.paused;
      this.paused = null;
      pending.resolve(false);
    }
    safety.clear();
    this.confirmation = null;
    this.emitEvent('screen:stop', { reason });
    audit.write({ type: 'stop', session: this.id, reason });
    return { ok: true, stopped: true, reason };
  }

  userActivity(kind = 'input') {
    if (this.status === 'executing' || this.status === 'planning') {
      try { this.abort?.abort(); } catch {}
      this.takeover = true;
      this.status = 'idle';
      this.emitEvent('screen:takeover', { kind, reason: 'Pengguna mengambil alih kontrol.' });
      audit.write({ type: 'takeover', session: this.id, kind });
      return { ok: true, takeover: true };
    }
    return { ok: true, takeover: false };
  }

  handleKey(event = {}) {
    const key = String(event.key || '').toLowerCase();
    const at = Number(event.at) || now();
    if (key === 'escape' || key === 'esc') {
      if (this.lastEsc && at - this.lastEsc <= ESC_WINDOW_MS) {
        this.lastEsc = null;
        return this.emergencyStop('esc-esc');
      }
      this.lastEsc = at;
      return { ok: true, armed: true };
    }
    return this.userActivity('keyboard');
  }

  async audio(buffer, mime = 'audio/webm') {
    if (!config.voice) return { ok: false, error: 'Voice control dinonaktifkan.' };
    try {
      const result = await voice.transcribe(buffer, mime);
      this.emitEvent('screen:transcript', { text: result.text, provider: result.provider });
      audit.write({ type: 'transcript', session: this.id, provider: result.provider, chars: result.text.length });
      return this.instruction(result.text, { source: 'voice' });
    } catch (err) {
      this.emitEvent('screen:error', { message: err.message, source: 'voice' });
      return { ok: false, error: err.message };
    }
  }

  statusReport() {
    return {
      id: this.id,
      mode: this.mode,
      status: this.status,
      takeover: this.takeover,
      stopped: this.stopped,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      frames: this.frameCount,
      frame: this.frame ? { seq: this.frame.seq, at: this.frame.at, hash: this.frame.hash, bytes: this.frame.bytes, width: this.frame.width, height: this.frame.height, target: this.frame.target } : null,
      pending: this.confirmation,
      adapter: this.adapter ? this.adapter.caps : null,
      history: this.history.slice(-12).reverse(),
      capabilities: modes.resolve(this.mode),
    };
  }

  snapshotFrame() {
    if (!this.frame) return null;
    return this.frame.dataUrl ? { ...this.frame } : { ...this.frame, dataUrl: null };
  }

  close() {
    this.emergencyStop('session-closed');
    this.removeAllListeners();
  }
}

module.exports = { ScreenSession, ESC_WINDOW_MS };
