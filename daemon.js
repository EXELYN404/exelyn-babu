'use strict';

require('dotenv').config();
try { require('./agent/autonomy/kernel').start({ workspace: process.cwd() }); } catch {}
try { require('./agent/autonomic/core').start({ workspace: process.cwd() }); } catch {}
try { require('./agent/hyper_autonomy/core').start({ workspace: process.cwd() }); } catch {}

const queue = require('./utils/task_queue');
const orchestrator = require('./orchestrator');

const POLL_INTERVAL = 5000; // cek queue tiap 5 detik

console.log('[daemon] Exelyn Babu Daemon started');
console.log('[daemon] PID:', process.pid);
console.log('[daemon] Watching task queue...');

// Save the PID so the process can be killed
const fs = require('fs');
const path = require('path');
fs.writeFileSync(path.resolve(__dirname, 'daemon.pid'), String(process.pid));

let isRunning = false;

async function processQueue() {
  if (isRunning) return;

  const pending = queue.getPending();
  if (pending.length === 0) return;

  isRunning = true;
  const task = pending[0];

  try {
    await orchestrator.run(task.input || task.description || '', { workspace: process.cwd() });
  } catch (err) {
    console.error('[daemon] Error:', err.message);
  }

  isRunning = false;
}

// Poll queue
setInterval(processQueue, POLL_INTERVAL);
processQueue(); // jalanin langsung pertama kali

// Handle graceful shutdown
process.on('SIGTERM', () => {
  console.log('[daemon] Stopping...');
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('[daemon] Stopping...');
  process.exit(0);
});
