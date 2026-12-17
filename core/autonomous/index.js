'use strict';

const store = require('./store');
const config = require('./config');
const prefilter = require('./prefilter');
const policy = require('./policy');
const tasks = require('./tasks');
const awareness = require('./awareness');
const chat = require('./chat');
const scheduler = require('./vn/scheduler');
const notify = require('./notify');
const daemon = require('./daemon');
const vn = require('./vn/pipeline');
const tts = require('./vn/tts');
const routing = require('./sync/routing');
const executors = require('./executors');

async function init() {
  await store.init();
  return api;
}

const api = {
  init,
  start: daemon.start,
  stop: daemon.stop,
  status: daemon.status,
  ingest: daemon.ingest,
  runTask: daemon.runTask,
  handleUserMessage: daemon.handleUserMessage,
  tick: daemon.tick,
  store,
  config: config.state,
  prefilter,
  policy,
  tasks,
  awareness,
  chat,
  scheduler,
  handleChatIntent: chat.handleIntent,
  notify,
  vn,
  tts,
  routing,
  executors,
};

module.exports = api;
