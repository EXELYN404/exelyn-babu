'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-plugins-'));
const pluginDir = path.join(root, 'demo');
process.env.EXELYN_PLUGIN_DIRS = root;
process.env.EXELYN_PLUGIN_STATE = path.join(root, 'plugins.json');

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

write(path.join(pluginDir, '.plugin', 'plugin.json'), JSON.stringify({
  name: 'demo-plugin',
  version: '1.2.3',
  description: 'Demo bundle',
}));
write(path.join(pluginDir, 'skills', 'demo-skill', 'SKILL.md'), [
  '---',
  'name: demo-skill',
  'description: Demo skill',
  '---',
  '',
  '# Demo skill',
].join('\n'));
write(path.join(pluginDir, 'hooks', 'hooks.json'), JSON.stringify({
  hooks: {
    PostToolUse: [{ matcher: 'read_file', hooks: [{ type: 'command', command: 'node -e "process.exit(0)"', timeout: 5 }] }],
  },
}));
write(path.join(pluginDir, '.mcp.json'), JSON.stringify({
  mcpServers: { demo: { command: 'node', args: ['-e', 'process.exit(0)'] } },
}));
write(path.join(pluginDir, 'agents', 'reviewer.md'), [
  '---',
  'name: plugin-reviewer',
  'description: Reviews changes',
  '---',
  '',
  'Review carefully.',
].join('\n'));
write(path.join(pluginDir, 'commands', 'hello.md'), [
  '---',
  'name: hello',
  'description: Say hello',
  '---',
  '',
  'Hello.',
].join('\n'));

const plugins = require('../agent/plugins');
const skills = require('../agent/skills');
const hooks = require('../agent/hooks');
const mcp = require('../agent/mcp');
const agents = require('../agent/agents');

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('plugin discovery reports manifest and components', () => {
  const found = plugins.find('demo-plugin');
  assert.ok(found);
  assert.equal(found.version, '1.2.3');
  assert.deepEqual(found.components, { skills: true, hooks: true, mcp: true, agents: true, commands: true, tools: false });
  assert.deepEqual(found.commands, ['hello']);
});

test('enabling a plugin registers skills, hooks, MCP servers, and agents', () => {
  const enabled = plugins.enable('demo-plugin');
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.loaded, true);
  assert.ok(skills.find('demo-skill'));
  assert.ok(hooks.load().some((hook) => hook.name.startsWith('demo-plugin:')));
  assert.ok(mcp.loadConfig().servers.demo);
  assert.ok(agents.list().some((agent) => agent.name === 'plugin-reviewer'));
  const info = plugins.info('demo-plugin');
  assert.equal(info.loaded, true);
  assert.equal(info.commands[0].name, 'hello');
});

test('disabling a plugin removes every registered component', () => {
  const disabled = plugins.disable('demo-plugin');
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.loaded, false);
  assert.equal(skills.find('demo-skill'), null);
  assert.equal(hooks.load().some((hook) => hook.name.startsWith('demo-plugin:')), false);
  assert.equal(mcp.loadConfig().servers.demo, undefined);
  assert.equal(agents.list().some((agent) => agent.name === 'plugin-reviewer'), false);
});
