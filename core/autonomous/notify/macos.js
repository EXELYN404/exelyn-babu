'use strict';

const { spawn, execFile } = require('child_process');

function which(binary) {
  return new Promise((resolve) => {
    execFile('which', [binary], { timeout: 3000 }, (err, stdout) => resolve(err ? '' : String(stdout).trim()));
  });
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

async function available() {
  return process.platform === 'darwin';
}

function replyScript(callback, message) {
  const url = `${callback.base}/api/autonomous/reply?token=${encodeURIComponent(callback.token)}`;
  const body = `{\\"text\\": $(osascript -e 'text returned of (display dialog "Balas EXELYN" default answer "" with title "EXELYN")'), \\"messageId\\": \\"${message.id}\\"}`;
  return `curl -s -X POST -H 'Content-Type: application/json' -d "${body}" ${shellQuote(url)}`;
}

async function send(message, callback) {
  const notifier = await which('terminal-notifier');
  if (notifier) {
    const args = ['-title', message.title || 'EXELYN', '-message', String(message.body || '').slice(0, 300), '-group', 'exelyn'];
    if (message.urgency === 'HIGH') args.push('-sound', 'Ping');
    const actions = Array.isArray(message.actions) ? message.actions.slice(0, 3) : [];
    for (const action of actions) {
      const url = `${callback.base}/api/autonomous/action?token=${encodeURIComponent(callback.token)}&action=${encodeURIComponent(action.action)}&taskId=${encodeURIComponent(action.taskId || '')}`;
      args.push('-actions', action.label, '-execute', `curl -s '${url}'`);
    }
    if (message.reply) args.push('-actions', 'Balas', '-execute', replyScript(callback, message));
    spawn(notifier, args, { detached: true, stdio: 'ignore' }).unref();
    return { ok: true, adapter: 'macos' };
  }
  const script = `display notification ${JSON.stringify(String(message.body || '').slice(0, 300))} with title ${JSON.stringify(message.title || 'EXELYN')}`;
  spawn('osascript', ['-e', script], { detached: true, stdio: 'ignore' }).unref();
  return { ok: true, adapter: 'macos' };
}

module.exports = { available, send, id: 'macos' };
