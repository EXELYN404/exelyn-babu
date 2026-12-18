'use strict';

const path = require('path');
const { App } = require('../tui/app');
const commands = require('../tui/commands');

const ROOT = path.resolve(__dirname, '..');
const ANSI = /\x1b\[[0-9;]*m/g;
const DANGEROUS = new Set([
  'clean', 'update', 'build-binary', 'commit', 'pr', 'pr-factory', 'worktree',
  'task-add', 'task-clear', 'project', 'skill', 'hub', 'toolset', 'schedule',
  'daemon', 'crew-daemon', 'serve', 'gateway', 'autonomy', 'engine', 'kanban',
  'batch', 'delegate', 'cron', 'loop', 'goal', 'policy', 'budget', 'offline',
  'mode', 'thinking', 'plan-mode', 'attach', 'detach', 'remote-run', 'queue',
]);

function clean(value) {
  return String(value == null ? '' : value).replace(ANSI, '').replace(/\r/g, '');
}

function makeApp() {
  const terminal = {
    isTTY: false,
    columns: 120,
    rows: 36,
    size: () => ({ cols: 120, rows: 36 }),
    write() {},
    on() {},
    off() {},
    start() {},
    stop() {},
    clear() {},
  };
  const app = new App({ terminal, workspace: ROOT, skipAutoSetup: true, turnTimeoutMs: 0 });
  app.session = { id: `web-bridge-${Date.now()}`, title: 'Web bridge', messages: [], updatedAt: Date.now() };
  app.state.messages = app.session.messages;
  app.state.session = app.session;
  app.state.status = { agentName: 'Exelyn Babu', version: 'web', model: 'auto' };
  app.captured = null;
  app.render = () => {};
  app.refreshStatus = () => {};
  app.saveSession = () => {};
  app.quit = () => { app.captured = { kind: 'quit' }; };
  app.withBusy = async (_label, fn) => fn();
  app.runAgent = async (text, options) => { app.captured = { kind: 'agent', text, options }; };
  app.runPlan = async (text) => { app.captured = { kind: 'agent', text, options: { forceIntent: 'plan' } }; };
  app.runCrew = async (text, options) => { app.captured = { kind: 'agent', text, options: { ...options, crew: true } }; };
  app.openSetup = () => { app.captured = { kind: 'ui', action: 'settings' }; };
  return app;
}

function itemsOf(overlay) {
  return (overlay.items || []).map((item) => ({
    label: clean(item.label || item.name || item.title || item.value || ''),
    description: clean(item.description || item.detail || ''),
    value: item.value == null ? '' : String(item.value),
  }));
}

function serialize(app) {
  if (app.captured?.kind === 'agent') {
    return {
      ok: true,
      kind: 'agent',
      text: app.captured.text,
      intent: app.captured.options?.forceIntent || '',
      options: app.captured.options || {},
    };
  }
  if (app.captured?.kind === 'ui') {
    return { ok: true, kind: 'ui', action: app.captured.action };
  }
  if (app.overlay) {
    const overlay = app.overlay;
    if (overlay.type === 'items') {
      return {
        ok: true,
        kind: 'items',
        title: clean(overlay.title),
        items: itemsOf(overlay),
        footer: clean(overlay.footer),
      };
    }
    return {
      ok: true,
      kind: 'body',
      title: clean(overlay.title),
      text: clean((overlay.body || []).join('\n')),
      footer: clean(overlay.footer),
    };
  }
  if (app.toast?.text) {
    return { ok: true, kind: 'toast', text: clean(app.toast.text), level: app.toast.level || 'info' };
  }
  const messages = (app.session?.messages || []).slice(-6).map((message) => ({
    role: message.role,
    content: clean(message.content || message.text || ''),
  })).filter((message) => message.content);
  if (messages.length) return { ok: true, kind: 'messages', messages };
  return { ok: true, kind: 'empty', text: 'Perintah selesai tanpa output.' };
}

async function run(name, args = '') {
  const command = commands.resolve(name);
  if (!command) return { ok: false, error: `Perintah tidak dikenal: /${name}` };
  const app = makeApp();
  try {
    await app.executeCommand({
      name: command.name,
      command,
      args: String(args || ''),
      raw: `/${command.name}${args ? ` ${args}` : ''}`,
    });
    return { ...serialize(app), command: command.name, group: command.group };
  } catch (error) {
    return { ok: false, error: clean(error.message || 'Perintah gagal dijalankan.'), command: command.name };
  }
}

function list() {
  return commands.list().map((command) => ({
    name: command.name,
    aliases: command.aliases,
    group: command.group,
    usage: command.usage,
    description: command.description,
    danger: DANGEROUS.has(command.name),
  }));
}

module.exports = { list, run, DANGEROUS };
