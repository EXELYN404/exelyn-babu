'use strict';

const { parentPort, workerData } = require('worker_threads');

try {
  const index = require('./repo_map').ensure({ workspace: workerData?.workspace });
  parentPort.postMessage({ ok: true, files: Object.keys(index.files || {}).length });
} catch (err) {
  parentPort.postMessage({ ok: false, error: err.message });
}
