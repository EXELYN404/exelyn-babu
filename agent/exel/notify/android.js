'use strict';

const { spawn } = require('child_process');
const { which, curlAction, curlReply } = require('./shell');

async function available() {
  return Boolean(await which('termux-notification'));
}

async function send(message, callback) {
  const bin = await which('termux-notification');
  if (!bin) return { ok: false, error: 'termux-notification tidak tersedia' };
  const priority = message.urgency === 'HIGH' ? 'high' : message.urgency === 'MEDIUM' ? 'default' : 'low';
  const args = [
    '--id', `exel-${message.id}`,
    '--title', message.title || 'EXEL',
    '--content', String(message.body || '').slice(0, 300),
    '--priority', priority,
    '--group', 'exel',
  ];
  let slot = 1;
  if (callback.base) {
    for (const action of message.actions || []) {
      const command = curlAction(callback, action.id, message.taskId);
      if (!command) continue;
      args.push(`--button${slot}`, action.label, `--button${slot}-action`, command);
      slot += 1;
    }
    if (message.reply && slot <= 3) {
      const command = curlReply(
        callback,
        message.messageId,
        `"$(termux-dialog text -t 'Balas EXEL' | python3 -c 'import json,sys; print(json.load(sys.stdin).get("text",""))')"`
      );
      args.push(`--button${slot}`, 'Balas', `--button${slot}-action`, command);
    }
  }
  spawn(bin, args, { detached: true, stdio: 'ignore' }).unref();
  return { ok: true, adapter: 'android' };
}

module.exports = { available, send, id: 'android' };
