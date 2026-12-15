'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('node:http');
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
    '<span>📱</span>',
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
  assert.ok(report.findings.some((item) => item.rule === 'emoji-icon'));
  assert.match(web.format(report), /WEB AUDIT/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('static audit flags HTML classes with no CSS rule', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-web-'));
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><html lang="en"><body><section class="hero"><h1>Hi</h1><div class="hero-actions"><a class="button" href="#x">Start</a></div></section></body></html>');
  fs.writeFileSync(path.join(root, 'styles.css'), '.hero { padding: 24px; }\n');
  const report = web.audit(root);
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((item) => item.rule === 'unstyled-class'));
  assert.ok(report.findings.some((item) => item.rule === 'hero-no-visual'));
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
    '{"action":"skill_view","args":{"name":"hallmark"}}',
    '{"action":"write_file","args":{"path":"landing.html","content":"<html><body><img src=\\"hero.png\\"></body></html>"}}',
    '{"action":"final","answer":"Selesai dan sudah diverifikasi."}',
    '{"action":"write_file","args":{"path":"landing.html","content":"<html lang=\\"id\\"><body><h1>Produk</h1><button type=\\"button\\">Mulai</button></body></html>"}}',
    '{"action":"web_audit","args":{"path":"."}}',
    '{"action":"final","answer":"Landing page selesai dan sudah diverifikasi."}',
  ];
  const result = await loop.run('Buat landing page.', {
    workspace: root,
    maxSteps: 20,
    judge: false,
    codingGate: false,
    designLintGate: false,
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

test('web gate requires web_verify when the prompt asks for rendered viewports', () => {
  const state = { input: 'Redesign the dashboard and verify at 390/768/1440 px', observations: [] };
  state.webAudit = { ok: true, blocking: [], summary: 'clean' };
  const blocked = web.gate(state, {});
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /web_verify/);
  state.webVerify = { ok: true, blocking: [], summary: 'clean' };
  assert.equal(web.gate(state, {}).ok, true);
});

test('evidence gate rejects viewport claims without web_verify', () => {
  const evidence = require('../agent/evidence');
  const state = {
    input: 'Redesign the dashboard and verify at 390/768/1440 px',
    taskFrame: { kind: 'web-build' },
    observations: [{ tool: 'web_audit', ok: true, result: 'clean' }],
  };
  const result = evidence.gate(state, {}, 'Selesai, sudah diverifikasi di 390/768/1440 px.');
  assert.equal(result.ok, false);
  assert.ok(result.contradictions.some((item) => /web_verify/.test(item)));
});

test('design audit rejects default rounded-card templates', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-design-audit-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'generic-ui', dependencies: { react: '^18.0.0' } }));
  fs.writeFileSync(path.join(root, 'index.html'), '<html lang="id"><body><h1>Dashboard</h1></body></html>');
  fs.writeFileSync(path.join(root, 'styles.css'), 'body{font-family:system-ui;color:#111827;background:#f3f4f6}.page-title{font-size:24px;font-weight:700}.card{background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;padding:20px}.stat-card{background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;padding:16px}');
  const report = web.audit(root, { design: true });
  assert.equal(report.design, true);
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((item) => item.rule === 'design-flat-hierarchy'));
  assert.ok(report.findings.some((item) => item.rule === 'design-default-cards'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('design audit accepts a fluid title declared in a shared heading rule and a later h1 rule', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-design-fluid-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'fluid-ui', dependencies: { react: '^18.0.0' } }));
  fs.writeFileSync(path.join(root, 'index.html'), '<html lang="id"><body><h1 class="hero-title">Ruang</h1></body></html>');
  fs.writeFileSync(path.join(root, 'styles.css'), ':root{--ink:#111}h1,h2,h3{font-family:Georgia,serif;font-weight:600}h1{font-size:clamp(4rem,10vw,8rem)}.hero-title{font-size:clamp(3rem,8vw,6rem)}');
  const report = web.audit(root, { design: true });
  assert.equal(report.findings.some((item) => item.rule === 'design-flat-hierarchy'), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('design audit rejects a parallel class system that misses app classes', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-design-coverage-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'coverage-ui', dependencies: { react: '^18.0.0' } }));
  fs.writeFileSync(path.join(root, 'App.tsx'), 'export default function App(){ return <main className="container"><section className="card"><div className="stat-card"><span className="label">Total</span><span className="value">1</span></div><button className="btn btn-primary">Tambah</button></section></main>; }');
  fs.writeFileSync(path.join(root, 'styles.css'), ':root{--ink:#111}.container{max-width:720px}.section{background:#fff;border-top:3px solid #111;border-radius:0}.page-title{font-family:Georgia,serif;font-size:clamp(2rem,4vw,3rem)}');
  const report = web.audit(root, { design: true });
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((item) => item.rule === 'design-selector-coverage'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('browser audit flags an svg hero with no visible paint', async () => {
  const html = [
    '<!doctype html><html><head><meta charset="utf-8"><title>Broken visual</title>',
    '<style>body{background:#0a0a0a;color:#fff;font-family:sans-serif}',
    '.hero-preview{width:600px;height:320px;background:rgba(17,17,17,.5);border:1px solid rgba(255,255,255,.1)}</style></head>',
    '<body><section class="hero"><div class="hero-preview">',
    '<svg viewBox="0 0 640 360"><rect x="24" y="24" width="592" height="292" fill="var(--glass-bg)" stroke="var(--glass-border)"/>',
    '<polyline points="120,260 180,200 240,240" stroke="var(--accent)" stroke-width="3" fill="none"/>',
    '<text x="108" y="88" fill="var(--text-muted)">Metrik harian</text></svg>',
    '</div></section></body></html>',
  ].join('');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const report = await web.browserAudit(`http://127.0.0.1:${port}/`, { viewports: [1440] });
    assert.equal(report.ok, false);
    assert.ok(report.findings.some((item) => item.rule === 'empty-visual'));
  } finally {
    server.close();
  }
}, { timeout: 30000 });
