'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { which, quote, endpoint } = require('./shell');

async function available() {
  return process.platform === 'darwin';
}

function appleString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function replyScript(message, callback) {
  const url = endpoint(callback, 'reply');
  if (!url) return '';
  const command = `TEXT="$answer"; curl -s -G --data-urlencode "text=$TEXT" --data-urlencode ${quote(`messageId=${message.messageId || ''}`)} ${quote(url)}`;
  return [
    'set answer to text returned of (display dialog "Balas EXEL" default answer "" with title "EXEL")',
    `if answer is not "" then do shell script ${appleString(command)}`,
    'end if',
  ].join('\n');
}

function approvalScript(message, callback) {
  const approve = endpoint(callback, 'action');
  if (!approve) return '';
  const approveUrl = `${approve}&action=approve&taskId=${encodeURIComponent(message.taskId || '')}`;
  const rejectUrl = `${approve}&action=reject&taskId=${encodeURIComponent(message.taskId || '')}`;
  return [
    'set answer to button returned of (display dialog "Setujui aksi ini?" buttons {"Tolak", "Setujui"} default button "Setujui" with title "EXEL")',
    `if answer is "Setujui" then do shell script ${appleString(`curl -s ${quote(approveUrl)}`)}`,
    `if answer is "Tolak" then do shell script ${appleString(`curl -s ${quote(rejectUrl)}`)}`,
  ].join('\n');
}

async function send(message, callback) {
  const notifier = await which('terminal-notifier');
  const hasActions = Boolean(callback.base);
  if (notifier) {
    const args = ['-title', message.title || 'EXEL', '-message', String(message.body || '').slice(0, 300), '-group', 'exel'];
    if (message.urgency === 'HIGH') args.push('-sound', 'Ping');
    if (hasActions) {
      const script = message.actions.length ? approvalScript(message, callback) : replyScript(message, callback);
      if (script) {
        const file = path.join(os.tmpdir(), `exel-${message.id}.applescript`);
        fs.writeFileSync(file, script, 'utf8');
        args.push('-execute', `osascript ${quote(file)}`);
      }
    }
    spawn(notifier, args, { detached: true, stdio: 'ignore' }).unref();
    return { ok: true, adapter: 'macos' };
  }
  const script = `display notification ${JSON.stringify(String(message.body || '').slice(0, 300))} with title ${JSON.stringify(message.title || 'EXEL')}`;
  spawn('osascript', ['-e', script], { detached: true, stdio: 'ignore' }).unref();
  return { ok: true, adapter: 'macos' };
}

module.exports = { available, send, id: 'macos' };
