'use strict';

const { spawn } = require('child_process');
const { which, curlAction, curlReply } = require('./shell');

async function available() {
  return Boolean(await which('notify-send'));
}

function replyCommand(callback, messageId) {
  return curlReply(callback, messageId, "$(zenity --entry --title='Balas EXEL' --text='Pesan untuk EXEL:' 2>/dev/null)");
}

async function send(message, callback) {
  const bin = await which('notify-send');
  if (!bin) return { ok: false, error: 'notify-send tidak tersedia' };
  const urgency = message.urgency === 'HIGH' ? 'critical' : message.urgency === 'MEDIUM' ? 'normal' : 'low';
  const args = [
    '--app-name=EXELYN',
    `--urgency=${urgency}`,
    '--icon=dialog-information',
    message.title || 'EXEL',
    String(message.body || '').slice(0, 400),
  ];
  const actions = [];
  if (callback.base) {
    for (const action of message.actions || []) {
      args.push(`--action=${action.id}=${action.label}`);
      actions.push(action.id);
    }
    if (message.reply && await which('zenity')) {
      args.push('--action=reply=Balas');
      actions.push('reply');
    }
  }
  args.push('--wait');
  const child = spawn(bin, args, { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.on('close', () => {
    const choice = output.trim();
    if (!choice || !callback.base) return;
    const command = choice === 'reply'
      ? replyCommand(callback, message.messageId)
      : curlAction(callback, choice, message.taskId);
    if (command) spawn('sh', ['-c', command], { detached: true, stdio: 'ignore' }).unref();
  });
  child.unref();
  return { ok: true, adapter: 'linux', actions };
}

module.exports = { available, send, id: 'linux' };
