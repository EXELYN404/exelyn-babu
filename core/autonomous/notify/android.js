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

async function available() {
  return Boolean(await which('termux-notification')) || Boolean(process.env.EXELYN_ANDROID_BRIDGE_URL);
}

async function sendBridge(message, callback) {
  const url = process.env.EXELYN_ANDROID_BRIDGE_URL.replace(/\/$/, '');
  const response = await fetch(`${url}/notify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Exelyn-Token': process.env.EXELYN_ANDROID_BRIDGE_TOKEN || callback.token },
    body: JSON.stringify({
      title: message.title,
      body: message.body,
      urgency: message.urgency,
      messageId: message.id,
      reply: Boolean(message.reply),
      actions: message.actions || [],
      callback: { base: callback.base, token: callback.token },
    }),
  });
  if (!response.ok) throw new Error(`bridge ${response.status}`);
  return { ok: true, adapter: 'android-bridge' };
}

async function send(message, callback) {
  if (process.env.EXELYN_ANDROID_BRIDGE_URL) return sendBridge(message, callback);
  const bin = await which('termux-notification');
  if (!bin) return { ok: false, error: 'termux-notification tidak tersedia' };
  const priority = message.urgency === 'HIGH' ? 'high' : message.urgency === 'MEDIUM' ? 'default' : 'low';
  const args = [
    '--id', `exelyn-${message.id}`,
    '--title', message.title || 'EXELYN',
    '--content', String(message.body || '').slice(0, 300),
    '--priority', priority,
    '--group', 'exelyn',
  ];
  const actions = Array.isArray(message.actions) ? message.actions.slice(0, 2) : [];
  actions.forEach((action, index) => {
    const url = `${callback.base}/api/autonomous/action?token=${encodeURIComponent(callback.token)}`;
    const body = JSON.stringify({ action: action.action, taskId: action.taskId || '' });
    args.push(`--button${index + 1}`, action.label, `--button${index + 1}-action`, `curl -s -X POST -H 'Content-Type: application/json' -d ${quote(body)} ${quote(url)}`);
  });
  if (message.reply) {
    const url = `${callback.base}/api/autonomous/reply?token=${encodeURIComponent(callback.token)}`;
    const reply = `TEXT=$(termux-dialog text -t 'Balas EXELYN' | python3 -c 'import json,sys; print(json.load(sys.stdin).get("text",""))'); [ -n "$TEXT" ] && curl -s -X POST -H 'Content-Type: application/json' -d "{\\"text\\": \\"$TEXT\\", \\"messageId\\": \\"${message.id}\\"}" ${quote(url)}`;
    args.push('--button3', 'Balas', '--button3-action', reply);
  }
  spawn(bin, args, { detached: true, stdio: 'ignore' }).unref();
  return { ok: true, adapter: 'android' };
}

module.exports = { available, send, id: 'android' };
