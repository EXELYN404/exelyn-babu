'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tools = require('../agent/modern_tools');
const projects = require('../utils/projects');
const skills = require('../agent/skills');
const guardrails = require('../agent/guardrails');
const toolsets = require('../agent/toolsets');
const cache = require('../agent/cache');
const commands = require('../tui/commands');

function backup(file) {
  const existed = fs.existsSync(file);
  const content = existed ? fs.readFileSync(file) : null;
  return () => {
    if (existed) fs.writeFileSync(file, content);
    else if (fs.existsSync(file)) fs.unlinkSync(file);
  };
}

test('built-in tool registry has 90+ uniquely named tools with metadata', () => {
  assert.ok(tools.TOOLS.length >= 90, `expected 90+ tools, got ${tools.TOOLS.length}`);
  const names = tools.TOOLS.map((tool) => tool.name);
  assert.equal(new Set(names).size, names.length, 'tool names must be unique');
  for (const tool of tools.TOOLS) {
    assert.ok(tool.name, 'name');
    assert.ok(tool.toolset, `${tool.name} toolset`);
    assert.ok(tool.description, `${tool.name} description`);
    assert.ok(tool.args, `${tool.name} args`);
    assert.ok(['read', 'write', 'exec'].includes(tool.risk), `${tool.name} risk`);
    assert.equal(typeof tool.run, 'function', `${tool.name} run`);
  }
  const schemas = tools.nativeSchemas(null, { toolsets: 'all' });
  assert.equal(schemas.length, tools.TOOLS.length);
  assert.match(tools.describe(null, { toolsets: 'all' }), /read_file/);
  const runCommand = tools.nativeSchemas(['run_command'], { toolsets: 'all' })[0];
  assert.deepEqual(Object.keys(runCommand.function.parameters.properties).sort(), ['background', 'command', 'cwd', 'env', 'stdin', 'timeout']);
  assert.ok(JSON.stringify(schemas).length < 65000, 'native schemas should stay compact');
});

test('projects support multi-folder paths and restore active project', () => {
  const restore = backup(projects.FILE);
  try {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-root-'));
    const api = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-api-'));
    const created = projects.create({
      name: 'Parity Project',
      folders: [{ name: 'root', path: root }, { name: 'api', path: api }],
      activate: true,
    });
    assert.equal(created.ok, true);
    assert.equal(projects.active().id, created.project.id);
    fs.writeFileSync(path.join(api, 'hello.txt'), 'halo');
    assert.equal(fs.readFileSync(projects.resolvePath('@api/hello.txt'), 'utf8'), 'halo');
    assert.equal(projects.displayPath(path.join(api, 'hello.txt')), '@api/hello.txt');
    assert.equal(projects.addFolder(created.project.id, 'docs', root).ok, true);
    assert.equal(projects.removeFolder(created.project.id, 'docs').ok, true);
    assert.equal(projects.remove(created.project.id).ok, true);
  } finally {
    restore();
  }
});

test('skills hub installs catalog skills and exposes bundles', async () => {
  const restoreHub = backup(skills.HUB_FILE);
  const installedDir = path.join(skills.DIR, 'systematic-debugging');
  const installedFile = path.join(installedDir, 'SKILL.md');
  const previous = fs.existsSync(installedFile) ? fs.readFileSync(installedFile, 'utf8') : null;
  try {
    const result = await skills.install('systematic-debugging');
    assert.equal(result.ok, true);
    assert.equal(skills.find('systematic-debugging').name, 'systematic-debugging');
    const bundle = skills.bundleSkills('engineering');
    assert.equal(bundle.ok, true);
    assert.ok(bundle.skills.some((skill) => skill.slug === 'systematic-debugging'));
  } finally {
    if (previous != null) fs.writeFileSync(installedFile, previous);
    else if (fs.existsSync(installedDir)) fs.rmSync(installedDir, { recursive: true, force: true });
    restoreHub();
  }
});

test('successful multi-tool tasks become reusable procedural skills', () => {
  const title = `parity-auto-${Date.now()}`;
  const created = skills.autoCreate({
    input: `Debug pipeline ${title}`,
    output: 'Pipeline berhasil diverifikasi dengan dua tool dan hasil yang konsisten.',
    observations: [
      { tool: 'read_file', args: { path: 'a.js' }, result: 'isi a' },
      { tool: 'run_command', args: { command: 'npm test' }, result: 'ok' },
    ],
    steps: [{ status: 'done' }],
    project: { id: 'default', name: 'Default' },
    enabled: true,
  });
  assert.equal(created.created, true);
  const file = path.join(skills.DIR, created.slug, 'SKILL.md');
  assert.equal(fs.existsSync(file), true);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('guardrails treat reordered tool arguments as the same signature', () => {
  const state = guardrails.create({});
  assert.equal(guardrails.checkRepeat(state, 'read_file', { path: 'a.js', limit: 2 }).steer, false);
  const repeat = guardrails.checkRepeat(state, 'read_file', { limit: 2, path: 'a.js' });
  assert.equal(repeat.steer, true);
  assert.match(repeat.message, /has been called/);
});

test('guardrails steer repeated calls and continue after failures by default', () => {
  const state = guardrails.create({});
  const args = { path: 'a.txt' };
  assert.equal(guardrails.checkRepeat(state, 'read_file', args).steer, false);
  for (let i = 0; i < 4; i++) {
    const repeat = guardrails.checkRepeat(state, 'read_file', args);
    assert.equal(repeat.steer, true);
    assert.equal(repeat.hardStop, false);
  }
  const fail = guardrails.create({});
  for (const command of ['a', 'b', 'c']) {
    assert.equal(guardrails.recordResult(fail, 'run_command', { command }, false, 'x').hardStop, false);
  }
});

test('guardrail hard stops remain available as an explicit opt-in', () => {
  const repeat = guardrails.create({ repeatHardStop: true, repeatHardStopAfter: 2 });
  const args = { path: 'a.txt' };
  guardrails.checkRepeat(repeat, 'read_file', args);
  assert.equal(guardrails.checkRepeat(repeat, 'read_file', args).hardStop, false);
  assert.equal(guardrails.checkRepeat(repeat, 'read_file', args).hardStop, true);

  const fail = guardrails.create({ failureHardStop: true, failureHardStopAfter: 2 });
  assert.equal(guardrails.recordResult(fail, 'run_command', { command: 'a' }, false, 'x').hardStop, false);
  assert.equal(guardrails.recordResult(fail, 'run_command', { command: 'b' }, false, 'x').hardStop, true);
});

test('toolsets can be toggled and restored', () => {
  const restore = backup(toolsets.FILE);
  try {
    assert.equal(toolsets.disable('media').ok, true);
    assert.equal(toolsets.isEnabled('media', {}), false);
    assert.equal(toolsets.enable('media').ok, true);
    assert.equal(toolsets.isEnabled('media', {}), true);
  } finally {
    restore();
  }
});

test('cache stores read results and clears on demand', () => {
  cache.clear();
  cache.setTool('read_file', { path: 'x' }, { workspace: '/tmp' }, 'value');
  assert.equal(cache.getTool('read_file', { path: 'x' }, { workspace: '/tmp' }), 'value');
  cache.clear();
  assert.equal(cache.getTool('read_file', { path: 'x' }, { workspace: '/tmp' }), null);
});

test('tools execute against a temporary workspace', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-exec-'));
  fs.writeFileSync(path.join(dir, 'note.txt'), 'baris satu\nbaris dua');
  const read = await tools.execute('read_file', { path: 'note.txt' }, { workspace: dir });
  assert.match(read, /baris satu/);
  const list = await tools.execute('list_files', { path: '.' }, { workspace: dir });
  assert.match(list, /note\.txt/);
});

test('TUI renders project context without horizontal overflow', () => {
  const { renderFrame } = require('../tui/render');
  const { visibleWidth } = require('../tui/text');
  const state = {
    screen: 'chat', mode: 'chat', busy: false, spinner: 0, messages: [], sessions: [],
    session: { title: 'Parity', messages: [], updatedAt: Date.now() },
    input: { text: '', cursor: 0 }, scroll: 0, toast: null, overlay: null, steps: [], commandList: [],
    status: {
      version: 'test', provider: 'nvidia', model: 'test', online: true, toolCount: 98, toolsetCount: 14,
      project: { id: 'parity', name: 'Parity', folders: [{ name: 'root', path: '/tmp/root' }, { name: 'api', path: '/tmp/api' }] },
      memory: { short: 1, long: 2, skills: 3 },
    },
  };
  for (const cols of [40, 60, 80, 120]) {
    const frame = renderFrame(state, { cols, rows: 30 });
    assert.equal(frame.lines.length, 30);
    assert.ok(frame.lines.every((line) => visibleWidth(line) <= cols), `overflow at ${cols}`);
  }
});

test('TUI exposes project, skill, hub, and guardrail commands', () => {
  for (const name of ['projects', 'project', 'skills', 'skill', 'hub', 'toolsets', 'toolset', 'cache', 'guardrails']) {
    assert.ok(commands.resolve(name), `${name} command missing`);
  }
  const names = commands.list().map((command) => command.name);
  assert.equal(new Set(names).size, names.length);
});

test('a tool that keeps calling after being blocked hard-stops instead of looping forever', () => {
  const guardrails = require('../agent/guardrails');
  const guard = guardrails.create({ repeatBlockAfter: 2, repeatBlockedHardStopAfter: 2 });
  const args = { path: 'landing.html', content: '<html></html>' };
  assert.equal(guardrails.checkRepeat(guard, 'write_file', args).steer, false);
  assert.equal(guardrails.checkRepeat(guard, 'write_file', args).steer, true);
  const blocked = guardrails.checkRepeat(guard, 'write_file', args);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.hardStop, false);
  assert.equal(guardrails.checkRepeat(guard, 'write_file', args).hardStop, false);
  const stopped = guardrails.checkRepeat(guard, 'write_file', args);
  assert.equal(stopped.hardStop, true);
  assert.match(stopped.message, /Hard stop/);
});
