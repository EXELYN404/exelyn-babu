'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const skills = require('../agent/skills');
const web = require('../agent/web_quality');
const tools = require('../agent/modern_tools');

function workspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-design-gate-'));
}

test('web routing puts the original frontend-design skill first and pauses old design skills', () => {
  const recommended = skills.recommend('buat website SaaS style pixel glassmorphism hitam putih', 8).map((item) => item.slug);
  assert.equal(recommended[0], 'frontend-design');
  assert.ok(!recommended.includes('hallmark'));
  assert.ok(!recommended.includes('anti-slop-design'));
  assert.ok(!recommended.includes('design-taste-frontend'));
  assert.ok(!recommended.includes('landing-page-generator'));
  assert.ok(!recommended.includes('popular-web-designs'));

  const triggered = skills.triggered('buat website SaaS style pixel glassmorphism hitam putih', { limit: 3 }).map((item) => item.slug);
  assert.equal(triggered[0], 'frontend-design');
});

test('UI writes are blocked until a design skill is loaded', async () => {
  const root = workspace();
  const ctx = {
    workspace: root,
    input: 'buat website SaaS style pixel glassmorphism hitam putih',
    taskFrame: { web: true, webBuild: true },
    state: { loadedSkills: new Set() },
    fullAccess: true,
    autoApprove: true,
  };
  const html = '<!doctype html><html lang="en"><body><h1>Test</h1></body></html>';

  await assert.rejects(
    () => tools.execute('write_file', { path: 'index.html', content: html }, ctx),
    /DESIGN SKILL GATE/,
  );
  assert.equal(fs.existsSync(path.join(root, 'index.html')), false);

  ctx.state.loadedSkills.add('frontend-design');
  const result = await tools.execute('write_file', { path: 'index.html', content: html }, ctx);
  assert.match(result, /File written: index\.html/);
  assert.equal(fs.existsSync(path.join(root, 'index.html')), true);

  fs.rmSync(root, { recursive: true, force: true });
});

test('final web gate blocks UI built without a design skill', () => {
  const state = {
    input: 'buat website SaaS style pixel glassmorphism hitam putih',
    savedFiles: ['index.html'],
    webAudit: { ok: true, blocking: [], summary: 'clean' },
    webVerify: { ok: true, blocking: [], summary: 'clean' },
    observations: [{ tool: 'web_verify' }],
  };
  const blocked = web.gate(state, {});
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /DESIGN SKILL GATE/);

  state.loadedSkills = new Set(['frontend-design']);
  assert.equal(web.gate(state, {}).ok, true);
});

test('final web gate re-audits the current UI instead of trusting a stale report', () => {
  const root = workspace();
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><html lang="en"><body><section class="hero"><h1>Hi</h1><a class="button" href="#x">Start</a></section></body></html>');
  fs.writeFileSync(path.join(root, 'styles.css'), '.hero { padding: 24px; }\n');
  const state = {
    input: 'buat website SaaS style pixel glassmorphism hitam putih',
    savedFiles: ['index.html', 'styles.css'],
    loadedSkills: new Set(['frontend-design']),
    webAudit: { ok: true, blocking: [], summary: 'clean' },
    webVerify: { ok: true, blocking: [], summary: 'clean' },
    observations: [{ tool: 'web_verify' }],
  };
  const blocked = web.gate(state, { workspace: root });
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /WEB GATE FAILED/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('generic sloplint blocks a sloppy UI before final', async () => {
  const root = workspace();
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><html lang="en"><body><h1>SaaS — now</h1><span>📱</span><a href="#">Start</a></body></html>');
  const state = {
    input: 'buat website SaaS style pixel glassmorphism hitam putih',
    savedFiles: ['index.html'],
    loadedSkills: new Set(['frontend-design']),
  };
  const result = await web.designLintGate(state, { workspace: root });
  assert.equal(result.ok, false);
  assert.match(result.message, /HALLMARK DESIGN GATE FAILED/);
  fs.rmSync(root, { recursive: true, force: true });
});
