'use strict';

const { EventEmitter } = require('events');
const { state: config, publicState } = require('./config');
const modes = require('./modes');
const safety = require('./safety');
const capture = require('./capture');
const audit = require('./audit');
const voice = require('./voice');
const { ScreenSession } = require('./session');
const { createPlanner } = require('./planner');
const { detect } = require('./adapters');
const { createScreenServer } = require('./server');

const events = new EventEmitter();
events.setMaxListeners(50);

const runtime = {
  server: null,
  session: null,
  planner: null,
  adapter: null,
  started: false,
  starting: null,
  captureTimer: null,
  captureBusy: false,
  captureFailures: 0,
  captureError: '',
  broadcast: null,
  log: [],
  lastError: '',
};

function remember(event) {
  runtime.log.push(event);
  if (runtime.log.length > 200) runtime.log.splice(0, runtime.log.length - 200);
  events.emit('event', event);
  if (typeof runtime.broadcast === 'function') {
    try { runtime.broadcast('screen', event); } catch {}
  }
}

function planner() {
  if (!runtime.planner) {
    runtime.planner = createPlanner({ plannerRole: config.plannerRole, fastRole: config.fastRole });
  }
  return runtime.planner;
}

function adapter() {
  if (!runtime.adapter) runtime.adapter = detect();
  return runtime.adapter;
}

function createSession(options = {}) {
  const session = new ScreenSession({
    mode: options.mode || config.mode,
    planner: planner(),
    adapter: adapter(),
  });
  session.on('event', remember);
  return session;
}

function current() {
  if (!runtime.session) runtime.session = createSession();
  return runtime.session;
}

function attach(broadcast) {
  runtime.broadcast = typeof broadcast === 'function' ? broadcast : null;
}

async function start(options = {}) {
  if (runtime.started) return status();
  if (runtime.starting) return runtime.starting;
  runtime.starting = (async () => {
    try {
      runtime.session = runtime.session || createSession();
      runtime.server = createScreenServer(api, {
        port: options.port || config.port,
        host: options.host || config.host,
        path: options.path || config.path,
        token: options.token || config.token,
      });
      const address = await runtime.server.listen();
      runtime.started = true;
      runtime.lastError = '';
      remember({ type: 'screen:server', at: Date.now(), ...address });
      if (config.capture && options.capture !== false) startCaptureLoop();
    } catch (err) {
      runtime.lastError = err.message;
      runtime.started = false;
      remember({ type: 'screen:error', at: Date.now(), message: `Server layar gagal: ${err.message}` });
    } finally {
      runtime.starting = null;
    }
    return status();
  })();
  return runtime.starting;
}

function startCaptureLoop() {
  if (runtime.captureTimer) return;
  const availability = capture.available();
  if (!availability.available) {
    runtime.captureError = `Tangkap layar tidak tersedia di ${availability.platform}.`;
    remember({ type: 'screen:warning', at: Date.now(), message: runtime.captureError });
    return;
  }
  runtime.captureError = '';
  runtime.captureTimer = setInterval(async () => {
    if (runtime.captureBusy || !runtime.session) return;
    runtime.captureBusy = true;
    try {
      const shot = await capture.capture();
      runtime.session.pushFrame(shot.buffer, { mime: shot.mime });
      runtime.captureFailures = 0;
    } catch (err) {
      runtime.captureFailures += 1;
      runtime.captureError = err.message;
      if (runtime.captureFailures === 1) remember({ type: 'screen:warning', at: Date.now(), message: err.message });
      if (runtime.captureFailures >= 5) {
        stopCaptureLoop();
        remember({ type: 'screen:warning', at: Date.now(), message: 'Tangkap layar otomatis dihentikan setelah 5 kegagalan.' });
      }
    } finally {
      runtime.captureBusy = false;
    }
  }, config.frameIntervalMs);
  if (runtime.captureTimer.unref) runtime.captureTimer.unref();
}

function stopCaptureLoop() {
  if (runtime.captureTimer) clearInterval(runtime.captureTimer);
  runtime.captureTimer = null;
}

async function stop() {
  stopCaptureLoop();
  safety.clear();
  if (runtime.session) {
    runtime.session.emergencyStop('engine-stop');
    runtime.session = null;
  }
  if (runtime.server) {
    await runtime.server.close();
    runtime.server = null;
  }
  runtime.started = false;
  return status();
}

function count() {
  return runtime.session ? 1 : 0;
}

function status() {
  const session = runtime.session;
  return {
    ok: true,
    started: runtime.started,
    url: runtime.server ? runtime.server.url : null,
    httpUrl: runtime.server ? runtime.server.httpUrl : null,
    mcp: runtime.server ? `${runtime.server.httpUrl}/mcp` : null,
    config: publicState(),
    adapter: adapter().caps,
    capture: { ...capture.available(), error: runtime.captureError },
    voice: voice.available(),
    lastError: runtime.lastError,
    session: session ? session.statusReport() : null,
    modes: modes.list(),
    recent: runtime.log.slice(-20).reverse(),
  };
}

const api = {
  start,
  stop,
  status,
  count,
  current,
  createSession,
  attach,
  setMode: (mode) => current().setMode(mode),
  run: (text, meta) => current().instruction(text, meta),
  confirm: (id, approve) => current().confirm(id, approve),
  handleKey: (event) => current().handleKey(event),
  userActivity: (kind) => current().userActivity(kind),
  pushFrame: (buffer, meta) => current().pushFrame(buffer, meta),
  frame: () => current().snapshotFrame(),
  audio: (buffer, mime) => current().audio(buffer, mime),
  transcribe: (buffer, mime) => voice.transcribe(buffer, mime),
  speak: (text, options) => voice.speak(text, options),
  audit: (limit) => audit.tail(limit),
  events,
  modes,
  safety,
  config,
  capture,
  voice,
};

module.exports = api;
