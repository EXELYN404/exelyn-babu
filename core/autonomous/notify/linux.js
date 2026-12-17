'use strict';

const { spawn, execFile } = require('child_process');

function which(binary) {
  return new Promise((resolve) => {
    execFile('which', [binary], { timeout: 3000 }, (err, stdout) => resolve(err ? '' : String(stdout).trim()));
  });
}

function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function actionCommand(callback, action) {
  const url = `${callback.base}/api/autonomous/action?token=${encodeURIComponent(callback.token)}`;
  const body = JSON.stringify({ action: action.action, taskId: action.taskId || '' });
  return `curl -s -X POST -H 'Content-Type: application/json' -d ${quote(body)} ${quote(url)}`;
}

function replyCommand(callback, message) {
  const url = `${callback.base}/api/autonomous/reply?token=${encodeURIComponent(callback.token)}`;
  const payload = `$(printf '%s' "$TEXT" | python3 -c 'import json,sys; print(json.dumps({"text": sys.stdin.read(), "messageId": "${message.id}"}))')`;
  return `TEXT=$(zenity --entry --title='Balas EXELYN' --text='Pesan untuk EXELYN:' 2>/dev/null) && [ -n "$TEXT" ] && curl -s -X POST -H 'Content-Type: application/json' -d ${payload} ${quote(url)}`;
}

async function available() {
  return Boolean(await which('notify-send'));
}

async function send(message, callback) {
  const notifySend = await which('notify-send');
  if (!notifySend) return { ok: false, error: 'notify-send tidak tersedia' };
  const urgency = message.urgency === 'HIGH' ? 'critical' : message.urgency === 'MEDIUM' ? 'normal' : 'low';
  const args = ['--app-name=EXELYN', `--urgency=${urgency}`, `--icon=dialog-information`, message.title || 'EXELYN', String(message.body || '').slice(0, 400)];
  const actions = Array.isArray(message.actions) ? message.actions.slice(0, 3) : [];
  for (const action of actions) {
    args.push(`--action=${action.id}=${action.label}`);
  }
  const zenity = await which('zenity');
  if (message.reply && zenity) args.push(`--action=reply=Balas`);
  args.push('--wait');

  const child = spawn(notifySend, args, { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.on('close', () => {
    const choice = output.trim();
    if (!choice) return;
    if (choice === 'reply') {
      const reply = replyCommand(callback, message);
      spawn('sh', ['-c', reply], { detached: true, stdio: 'ignore' }).unref();
      return;
    }
    const action = actions.find((item) => item.id === choice);
    if (action) spawn('sh', ['-c', actionCommand(callback, action)], { detached: true, stdio: 'ignore' }).unref();
  });
  child.unref();
  return { ok: true, adapter: 'linux' };
}

module.exports = { available, send, id: 'linux' };
