'use strict';

const vm = require('vm');

let sequence = 0;
const pending = new Map();

function send(message) {
  if (process.send) process.send(message);
}

function callTool(name, args) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    send({ type: 'tool', id, name, args: args || {} });
  });
}

function execute(code, options = {}) {
  let stdout = '';
  const print = (...values) => { stdout += `${values.map((value) => typeof value === 'string' ? value : JSON.stringify(value)).join(' ')}\n`; };
  const context = vm.createContext({
    tool: callTool,
    print,
    console: { log: print, info: print, warn: print, error: print },
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    Math,
    Date,
  });
  const timeout = Math.max(1000, Number(options.timeout) || 30000);
  Promise.resolve()
    .then(() => vm.runInContext(`(async () => {\n${code}\n})()`, context, { timeout }))
    .then((value) => {
      if (value !== undefined) print(value);
      send({ type: 'done', ok: true, stdout, stderr: '' });
    })
    .catch((err) => send({ type: 'done', ok: false, stdout, stderr: err && err.message ? err.message : String(err) }));
}

process.on('message', (message) => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'run') return execute(String(message.code || ''), message);
  if (message.type === 'tool_result') {
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if (message.ok) item.resolve(message.result);
    else item.reject(new Error(message.error || 'tool failed'));
  }
});

process.on('uncaughtException', (err) => send({ type: 'done', ok: false, stdout: '', stderr: err.message }));
process.on('unhandledRejection', (err) => send({ type: 'done', ok: false, stdout: '', stderr: err && err.message ? err.message : String(err) }));
