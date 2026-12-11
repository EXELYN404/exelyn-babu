'use strict';

const { parentPort } = require('worker_threads');
const auto = require('./auto_context');

parentPort.on('message', (message) => {
  try {
    const result = auto.discover(String(message?.input || ''), message?.ctx || {});
    parentPort.postMessage({ id: message?.id, ok: true, result });
  } catch (err) {
    parentPort.postMessage({ id: message?.id, ok: false, error: err.message });
  }
});
