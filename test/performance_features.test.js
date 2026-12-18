'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

function tempDir(prefix = 'exelyn-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

test('prompt cache returns exact results and skips tool calls', () => {
  process.env.EXELYN_PROMPT_CACHE_TTL_MS = '60000';
  const cache = require('../provider/prompt_cache');
  cache.clear();
  const payload = { prompt: 'halo', role: 'default', temperature: 0.1 };
  assert.equal(cache.get('call', 'groq', 'm', payload, {}), null);
  cache.set('call', 'groq', 'm', payload, 'jawaban', {});
  assert.equal(cache.get('call', 'groq', 'm', payload, {}), 'jawaban');
  assert.equal(cache.get('call', 'groq', 'm', payload, { tools: [{ name: 'x' }] }), null);
  assert.equal(cache.get('call', 'groq', 'm', payload, { temperature: 0.9 }), null);
  const stats = cache.info();
  assert.ok(stats.hits >= 1);
  assert.ok(stats.sets >= 1);
  cache.clear();
});

test('prompt cache can opt in to native tool responses', () => {
  process.env.EXELYN_PROMPT_CACHE_TTL_MS = '60000';
  const cache = require('../provider/prompt_cache');
  cache.clear();
  const payload = { messages: [{ role: 'user', content: 'halo' }], tools: [{ name: 'x' }] };
  const options = { tools: [{ name: 'x' }], cacheTools: true, temperature: 0.2 };
  assert.equal(cache.get('chat', 'groq', 'm', payload, options), null);
  cache.set('chat', 'groq', 'm', payload, { content: 'ok', tool_calls: [] }, options);
  assert.equal(cache.get('chat', 'groq', 'm', payload, options).content, 'ok');
  cache.clear();
});

test('stream aborts when the provider never sends a first token', async () => {
  const https = require('https');
  const original = https.request;
  process.env.EXELYN_FIRST_TOKEN_TIMEOUT_MS = '20';
  https.request = () => {
    const req = new EventEmitter();
    req.write = () => {};
    req.end = () => {};
    req.setTimeout = () => {};
    req.destroy = (err) => req.emit('error', err);
    return req;
  };
  try {
    await assert.rejects(
      () => require('../provider/chat_stream').chatStream({ hostname: 'example.test', path: '/v1/chat', headers: {}, payload: {} }),
      /first token timeout/
    );
  } finally {
    https.request = original;
    delete process.env.EXELYN_FIRST_TOKEN_TIMEOUT_MS;
  }
});

test('stream heartbeat does not reset the first-token watchdog', async () => {
  const http = require('http');
  const server = http.createServer((req, res) => {
    req.on('data', () => {});
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const timer = setInterval(() => res.write(': keep-alive\n\n'), 5);
    req.on('close', () => clearInterval(timer));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  process.env.EXELYN_FIRST_TOKEN_TIMEOUT_MS = '40';
  process.env.EXELYN_STREAM_IDLE_TIMEOUT_MS = '1000';
  try {
    await assert.rejects(
      () => require('../provider/chat_stream').chatStream({
        hostname: '127.0.0.1',
        port,
        path: '/v1/chat/completions',
        protocol: 'http:',
        headers: {},
        payload: { model: 'test', messages: [] },
        timeoutMs: 1000,
      }),
      /first token timeout/
    );
  } finally {
    delete process.env.EXELYN_FIRST_TOKEN_TIMEOUT_MS;
    delete process.env.EXELYN_STREAM_IDLE_TIMEOUT_MS;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('stream idle watchdog aborts after real output stops', async () => {
  const http = require('http');
  const server = http.createServer((req, res) => {
    req.on('data', () => {});
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"a"}}]}\n\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  process.env.EXELYN_FIRST_TOKEN_TIMEOUT_MS = '500';
  process.env.EXELYN_STREAM_IDLE_TIMEOUT_MS = '40';
  try {
    await assert.rejects(
      () => require('../provider/chat_stream').chatStream({
        hostname: '127.0.0.1',
        port,
        path: '/v1/chat/completions',
        protocol: 'http:',
        headers: {},
        payload: { model: 'test', messages: [] },
        timeoutMs: 1000,
      }),
      /Stream stalled/
    );
  } finally {
    delete process.env.EXELYN_FIRST_TOKEN_TIMEOUT_MS;
    delete process.env.EXELYN_STREAM_IDLE_TIMEOUT_MS;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('prompt cache key is stable across object key order', () => {
  const cache = require('../provider/prompt_cache');
  assert.equal(
    cache.key('call', 'p', 'm', { a: 1, b: { c: 2, d: 3 } }),
    cache.key('call', 'p', 'm', { b: { d: 3, c: 2 }, a: 1 })
  );
});

test('semantic index builds, searches, and updates incrementally', () => {
  const root = tempDir();
  const indexFile = path.join(root, 'index.json');
  process.env.EXELYN_SEMANTIC_INDEX = indexFile;
  write(path.join(root, 'src', 'billing.js'), 'function parseInvoice(total) { return total * 1.1; }\n');
  write(path.join(root, 'src', 'auth.js'), 'function verifyPassword(hash) { return hash.length > 10; }\n');
  const semantic = require('../agent/semantic_index');
  const built = semantic.build({ workspace: root });
  assert.equal(built.totalChunks, 2);
  const invoice = semantic.search('invoice calculator', { workspace: root });
  assert.equal(invoice.results[0].file, 'src/billing.js');
  write(path.join(root, 'src', 'shipping.js'), 'function estimateShipping(weight) { return weight * 4; }\n');
  const updated = semantic.update({ workspace: root });
  assert.equal(updated.changed, 1);
  assert.equal(updated.totalChunks, 3);
  const shipping = semantic.search('shipping estimate', { workspace: root });
  assert.equal(shipping.results[0].file, 'src/shipping.js');
  assert.ok(semantic.stats({ workspace: root }).files >= 3);
  delete process.env.EXELYN_SEMANTIC_INDEX;
  fs.rmSync(root, { recursive: true, force: true });
});

test('session digest keeps goals, files, and resume prompt', () => {
  const root = tempDir();
  process.env.EXELYN_SESSIONS_DIR = root;
  write(path.join(root, 'sessions', 'abc.json'), JSON.stringify({
    id: 'abc',
    title: 'Perbaiki login',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T01:00:00.000Z',
    messages: [
      { role: 'user', content: 'Perbaiki login di src/auth.js' },
      { role: 'assistant', content: 'Saya cek src/auth.js dan menemukan bug.' },
      { role: 'tool', name: 'read_file', content: 'ok' },
    ],
  }));
  delete require.cache[require.resolve('../agent/session_index')];
  const index = require('../agent/session_index');
  const digest = index.digest('abc');
  assert.equal(digest.ok, true);
  assert.equal(digest.title, 'Perbaiki login');
  assert.ok(digest.files.includes('src/auth.js'));
  assert.match(digest.lastUser, /login/);
  const resumed = index.resumePrompt('abc');
  assert.match(resumed.prompt, /Do not repeat completed work/);
  assert.match(index.formatDigest(digest), /Perbaiki login/);
  delete process.env.EXELYN_SESSIONS_DIR;
  delete require.cache[require.resolve('../agent/session_index')];
  fs.rmSync(root, { recursive: true, force: true });
});

test('PR heuristics catch secrets, debug output, and focused tests', () => {
  const review = require('../agent/pr_review');
  const diff = [
    'diff --git a/src/a.js b/src/a.js',
    '--- a/src/a.js',
    '+++ b/src/a.js',
    '@@ -1,0 +1,4 @@',
    '+const token = "ghp_abcdefghijklmnopqrstuvwxyz1234567890";',
    '+console.log("debug");',
    '+test.only("x", () => {});',
    '+// TODO: remove',
  ].join('\n');
  const result = review.heuristicReview(diff);
  assert.equal(result.files.length, 1);
  assert.ok(result.comments.some((item) => item.severity === 'critical'));
  assert.ok(result.comments.some((item) => /console-log/.test(item.body)));
  assert.ok(result.comments.some((item) => /focused-test/.test(item.body)));
});

test('PR review posts a review when requested', async () => {
  const github = require('../agent/github_api');
  const review = require('../agent/pr_review');
  const original = { pull: github.pull, pullDiff: github.pullDiff, postReview: github.postReview };
  github.pull = async () => ({ number: 7, title: 'Test', html_url: 'https://example.test/pr/7', head: { ref: 'feature' }, base: { ref: 'main' } });
  github.pullDiff = async () => 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,0 +1,1 @@\n+console.log(1)\n';
  github.postReview = async () => ({ html_url: 'https://example.test/review/1' });
  try {
    const result = await review.review({ cwd: process.cwd(), number: 7, ai: false, post: true });
    assert.equal(result.ok, true);
    assert.equal(result.pr.number, 7);
    assert.ok(result.posted.html_url);
  } finally {
    github.pull = original.pull;
    github.pullDiff = original.pullDiff;
    github.postReview = original.postReview;
  }
});

test('CI watch fixes a failed run and detects the green run', async () => {
  const github = require('../agent/github_api');
  const ci = require('../agent/ci_autofix');
  const original = { repo: github.repo, latestRun: github.latestRun, runJobs: github.runJobs, jobLog: github.jobLog };
  github.repo = () => ({ full: 'owner/repo', owner: 'owner', name: 'repo' });
  let calls = 0;
  github.latestRun = async () => {
    calls += 1;
    return calls === 1
      ? { id: 1, status: 'completed', conclusion: 'failure', head_branch: 'main', name: 'CI' }
      : { id: 2, status: 'completed', conclusion: 'success', head_branch: 'main', name: 'CI' };
  };
  github.runJobs = async () => [{ id: 10, name: 'test', conclusion: 'failure' }];
  github.jobLog = async () => 'AssertionError: expected 1 but got 2';
  try {
    let fixed = false;
    const result = await ci.watch(process.cwd(), {
      branch: 'main',
      maxAttempts: 1,
      commit: false,
      pollMs: 10,
      waitTimeoutMs: 5000,
      fix: async ({ logs }) => {
        fixed = /AssertionError/.test(logs);
        return { ok: true };
      },
    });
    assert.equal(fixed, true);
    assert.equal(result.ok, true);
    assert.equal(result.status, 'green');
    assert.equal(result.run.id, 2);
  } finally {
    github.repo = original.repo;
    github.latestRun = original.latestRun;
    github.runJobs = original.runJobs;
    github.jobLog = original.jobLog;
  }
});

test('security pack detects secrets and writes an SBOM', async () => {
  const root = tempDir();
  write(path.join(root, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0', license: 'MIT' }));
  write(path.join(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'demo', version: '1.0.0' }, 'node_modules/left-pad': { version: '1.0.0', license: 'MIT' } } }));
  write(path.join(root, 'src', 'config.js'), 'const key = "ghp_abcdefghijklmnopqrstuvwxyz1234567890";\n');
  const security = require('../agent/security_pack');
  const report = await security.scan(root, { audit: false, license: false, sbom: true, writeSbom: true });
  assert.equal(report.ok, false);
  assert.ok(report.secrets.some((item) => item.kind === 'github-token'));
  assert.equal(report.sbom.components, 1);
  assert.ok(fs.existsSync(path.join(root, '.exelyn', 'sbom.json')));
  assert.match(security.format(report), /github-token/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('memory bundle exports, inspects, and previews import without writing', () => {
  const root = tempDir();
  const bundle = require('../agent/memory_bundle');
  const file = path.join(root, 'team.json');
  const written = bundle.writeBundle(file, { includeSkills: false });
  assert.equal(written.ok, true);
  const preview = bundle.inspect(file);
  assert.equal(preview.skills, 0);
  const imported = bundle.importBundle(file, { apply: false });
  assert.equal(imported.applied, false);
  assert.ok(imported.preview);
  assert.equal(bundle.mergeLines('- a\n- b', '- b\n- c'), '- a\n- b\n- c');
  fs.rmSync(root, { recursive: true, force: true });
});

test('marketplace exposes catalog, search, and formatting', () => {
  const marketplace = require('../agent/marketplace');
  const catalog = marketplace.catalog();
  assert.ok(Array.isArray(catalog));
  assert.ok(Array.isArray(marketplace.search('security')));
  assert.match(marketplace.format([]), /No matching skills/);
  assert.ok(Array.isArray(marketplace.snapshots()));
});

test('remote runner resolves base URL and formats state', () => {
  const remote = require('../agent/remote_runner');
  assert.equal(remote.baseUrl({ url: 'http://localhost:1234/' }), 'http://localhost:1234');
  const text = remote.format({ ok: true, state: { id: 's1', status: 'done', output: 'selesai', events: [] } });
  assert.match(text, /s1/);
  assert.match(text, /selesai/);
});
