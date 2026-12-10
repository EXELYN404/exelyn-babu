'use strict';

const { execFile } = require('child_process');

function available(command = 'termux-notification') {
  return new Promise((resolve) => {
    execFile('sh', ['-c', `command -v ${command}`], { timeout: 1500 }, (err) => resolve(!err));
  });
}

function run(command, args = []) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 5000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, output: String(stdout || '').trim(), error: err ? String(stderr || err.message).trim() : '' });
    });
  });
}

async function notifyApproval(id, request = {}, options = {}) {
  if (!(await available())) return { ok: false, skipped: true, error: 'termux-notification tidak tersedia.' };
  const command = options.command || `exelyn-babu approval ${id} approve`;
  const reject = options.reject || `exelyn-babu approval ${id} reject`;
  return run('termux-notification', [
    '--title', 'EXELYN BABU · approval',
    '--content', `${request.tool || 'tool'}: ${request.description || 'butuh izin'}`,
    '--id', `exelyn-${id}`,
    '--button1', 'Approve',
    '--button1-action', command,
    '--button2', 'Reject',
    '--button2-action', reject,
    '--priority', 'high',
  ]);
}

async function notifyDone(text, options = {}) {
  if (!(await available())) return { ok: false, skipped: true };
  return run('termux-notification', [
    '--title', options.title || 'EXELYN BABU',
    '--content', String(text || 'Selesai').slice(0, 500),
    '--id', options.id || 'exelyn-done',
    '--priority', options.priority || 'default',
  ]);
}

module.exports = { available, notifyApproval, notifyDone };
