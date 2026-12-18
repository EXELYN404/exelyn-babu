'use strict';

const { execFile } = require('child_process');

function which(binary) {
  return new Promise((resolve) => {
    execFile('which', [binary], { timeout: 3000 }, (error, stdout) => resolve(error ? '' : String(stdout).trim()));
  });
}

function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function endpoint(callback, route) {
  if (!callback || !callback.base) return '';
  const base = String(callback.base).replace(/\/$/, '');
  return `${base}/api/exel/${route}?token=${encodeURIComponent(callback.token || '')}`;
}

function curlAction(callback, action, taskId) {
  const url = endpoint(callback, 'action');
  if (!url) return '';
  return `curl -s -G --data-urlencode ${quote(`action=${action}`)} --data-urlencode ${quote(`taskId=${taskId || ''}`)} ${quote(url)}`;
}

function curlReply(callback, messageId, textExpression) {
  const url = endpoint(callback, 'reply');
  if (!url) return '';
  return `TEXT=${textExpression}; [ -n "$TEXT" ] && curl -s -G --data-urlencode "text=$TEXT" --data-urlencode ${quote(`messageId=${messageId || ''}`)} ${quote(url)}`;
}

module.exports = { which, quote, endpoint, curlAction, curlReply };
