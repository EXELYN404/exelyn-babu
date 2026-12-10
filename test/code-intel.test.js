'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const repoMap = require('../agent/repo_map');
const agents = require('../agent/agents');
const scheduler = require('../agent/scheduler');

test('repo map indexes symbols and imports', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-map-'));
  fs.writeFileSync(path.join(dir, 'app.js'), 'import x from "./lib";\nexport function hello() {}\nclass Thing {}\n');
  fs.writeFileSync(path.join(dir, 'lib.js'), 'export const lib = () => 1;\n');
  const result = repoMap.summary({ workspace: dir }, 10);
  assert.equal(result.files, 2);
  assert.ok(result.symbols >= 2);
  assert.ok(repoMap.searchSymbols('hello', { workspace: dir }).length >= 1);
  assert.ok(repoMap.findReferences('hello', { workspace: dir }).length >= 1);
});

test('custom agent profiles parse frontmatter and body', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-agent-'));
  fs.writeFileSync(path.join(dir, 'reviewer.md'), '---\nname: reviewer\ndescription: Review code\nmodel: test-model\ntools: [read_file, git_diff]\n---\nKamu reviewer.\n');
  const list = agents.list({ agentsDir: dir });
  const reviewer = list.find((agent) => agent.name === 'reviewer');
  assert.ok(reviewer);
  assert.deepEqual(reviewer.tools, ['read_file', 'git_diff']);
  assert.match(reviewer.body, /reviewer/);
});

test('natural schedule parser supports daily, weekly, and interval jobs', () => {
  const daily = scheduler.parse('setiap hari 09:30');
  assert.equal(daily.type, 'daily');
  assert.equal(daily.hour, 9);
  assert.equal(daily.minute, 30);
  const weekly = scheduler.parse('setiap senin 08:00');
  assert.equal(weekly.type, 'weekly');
  assert.equal(weekly.day, 1);
  const interval = scheduler.parse('setiap 15 menit');
  assert.equal(interval.type, 'interval');
  assert.equal(interval.everyMs, 900000);
});
