'use strict';

let broadcaster = null;

function setBroadcaster(fn) {
  broadcaster = typeof fn === 'function' ? fn : null;
}

async function available() {
  return true;
}

async function send(message) {
  if (broadcaster) {
    broadcaster('notify', {
      id: message.id,
      title: message.title,
      body: message.body,
      urgency: message.urgency,
      actions: message.actions || [],
      reply: Boolean(message.reply),
      taskId: message.taskId,
      messageId: message.messageId,
    });
  }
  return { ok: true, adapter: 'web' };
}

module.exports = { available, send, setBroadcaster, id: 'web' };
