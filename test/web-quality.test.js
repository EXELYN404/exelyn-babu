'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const web = require('../agent/web_quality');
const frame = require('../agent/task_frame');
const workingMemory = require('../utils/working_memory');
const skills = require('../agent/skills');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-web-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    name: 'fixture-ui',
    dependencies: { react: '^19.0.0', tailwindcss: '^4.0.0' },
    scripts: { dev: 'vite', build: 'vite build' },
  }));
  fs.writeFileSync(path.join(root, 'index.html'), [
    '<!doctype html>',
    '<html>',
    '<body>',
    '<h1>Welcome</h1>',
    '<h3>Features</h3>',
    '<img src="hero.png">',
    '<button></button>',
    '<a href="#">Learn more</a>',
    '<div dangerouslySetInnerHTML={{__html: html}}></div>',
    '<p>Lorem ipsum dolor sit amet.</p>',
    '</body>',
    '</html>',
  ].join('\n'));
  fs.writeFileSync(path.join(root, 'src', 'style.css'), [
    'body { font-family: Inter, sans-serif; }',
    '.hero { background: linear-gradient(90deg, #8b5cf6, #6366f1); overflow-x: hidden; }',
    '.card { transition: all 0.3s; }',
    'button:focus { outline: none; }',
  ].join('\n'));
  return root;
}

test('web task detection separates build work from questions', () => {
  assert.equal(web.isWebTask('buat landing page SaaS'), true);
  assert.equal(web.isWebBuildTask('buat landing page SaaS'), true);
  assert.equal(web.isWebBuildTask('jelaskan apa itu anti-slop'), false);
  assert.equal(web.isWebTask('perbaiki bug database'), false);
});

test('static web audit finds security, accessibility, and anti-slop issues', () => {
  const root = fixture();
  const report = web.audit(root);
  assert.equal(report.ok, false);
  assert.equal(report.stack.frameworks.includes('React'), true);
  assert.ok(report.counts.high >= 3);
  assert.ok(report.findings.some((item) => item.rule === 'unsafe-html'));
  assert.ok(report.findings.some((item) => item.rule === 'img-alt'));
  assert.ok(report.findings.some((item) => item.rule === 'purple-gradient'));
  assert.ok(report.findings.some((item) => item.rule === 'placeholder-content'));
  assert.match(web.format(report), /WEB AUDIT/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('web gate requires real verification for a build task', () => {
  const state = { input: 'buat landing page SaaS', observations: [] };
  const blocked = web.gate(state, {});
  assert.equal(blocked.ok, false);
  assert.equal(blocked.kind, 'web');

  state.webAudit = { ok: true, blocking: [], summary: 'clean' };
  assert.equal(web.gate(state, {}).ok, true);

  state.webAudit = { ok: false, blocking: [{ rule: 'img-alt', message: 'missing alt' }], summary: '1 high' };
  assert.equal(web.gate(state, {}).ok, false);
});

test('task frame carries surface, constraints, and acceptance criteria', () => {
  const result = frame.analyze('buat dashboard analytics yang responsif dan aman');
  assert.equal(result.kind, 'web-build');
  assert.equal(result.surface.id, 'monitor');
  assert.ok(result.constraints.some((item) => /390/.test(item)));
  assert.ok(result.acceptance.some((item) => /web_audit/.test(item)));
  assert.match(frame.render(result), /TASK FRAME/);
});

test('task frame treats a general question as a question, not a coding task', () => {
  const task = frame.analyze('kita sedang membangun project apa?');
  assert.equal(task.question, true);
  assert.equal(task.kind, 'question');
  assert.match(task.acceptance[0], /answer/i);
});

test('task frame does not continue an old goal for a new task', () => {
  const task = frame.analyze('buat project baru aplikasi catatan', {
    workingMemory: { goal: 'kasino mahjong.py', continuation: false },
  });
  assert.ok(!task.constraints.some((item) => /kasino mahjong/.test(item)));
});

test('task frame persists into working memory', () => {
  const result = frame.analyze('buat landing page SaaS');
  const state = workingMemory.applyTaskFrame(workingMemory.derive([], 'buat landing page SaaS', null), result);
  const rendered = workingMemory.render(state);
  assert.match(rendered, /Task kind: web-build/);
  assert.match(rendered, /Acceptance criteria/);
});

test('web task routing prioritizes anti-slop and design QA skills', () => {
  const recommended = skills.recommend('buat landing page SaaS yang tidak generik', 8).map((item) => item.slug);
  assert.ok(recommended.includes('anti-slop-design'));
  assert.ok(recommended.includes('design-taste-frontend') || recommended.includes('hallmark'));
  const triggered = skills.triggered('buat landing page SaaS', { limit: 3 }).map((item) => item.slug);
  assert.ok(triggered.includes('anti-slop-design'));
});

test('agent loop forces web verification before a final answer', async () => {
  const loop = require('../agent/modern_loop');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-web-loop-'));
  const responses = [
    '{"action":"write_file","args":{"path":"landing.html","content":"<html><body><img src=\\"hero.png\\"></body></html>"}}',
    '{"action":"final","answer":"Selesai."}',
    '{"action":"web_audit","args":{"path":"."}}',
    '{"action":"final","answer":"Selesai."}',
    '{"action":"write_file","args":{"path":"landing.html","content":"<html lang=\\"id\\"><body><h1>Produk</h1><button type=\\"button\\">Mulai</button></body></html>"}}',
    '{"action":"web_audit","args":{"path":"."}}',
    '{"action":"final","answer":"Landing page selesai dan sudah diverifikasi."}',
  ];
  const result = await loop.run('Buat landing page.', {
    workspace: root,
    maxSteps: 20,
    judge: false,
    codingGate: false,
    lsp: false,
    autoSkills: false,
    autoApprove: true,
    callModel: async () => responses.shift() || '{"action":"final","answer":"selesai"}',
  });
  assert.equal(result.success, true);
  assert.match(result.output, /diverifikasi/);
  assert.ok(fs.existsSync(path.join(root, 'landing.html')));
  fs.rmSync(root, { recursive: true, force: true });
});

test('web tasks route web_audit and web_verify tools', () => {
  const router = require('../agent/tool_router');
  const routing = router.route('Buat landing page SaaS modern.');
  assert.ok(routing.tools.includes('web_audit'));
  assert.ok(routing.tools.includes('web_verify'));
});
