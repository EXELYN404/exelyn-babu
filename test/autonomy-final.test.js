'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-autonomy-'));
process.env.EXELYN_JOBS_DIR = path.join(root, 'jobs');
process.env.EXELYN_KANBAN_DIR = path.join(root, 'kanban');
process.env.EXELYN_TRAJECTORY_DIR = path.join(root, 'trajectories');
process.env.EXELYN_BATCH_DIR = path.join(root, 'batches');
process.env.EXELYN_MCP_AUDIT = path.join(root, 'mcp-audit.jsonl');

const jobs = require('../agent/job_store');
const delegation = require('../agent/delegation');
const kanban = require('../agent/kanban');
const cron = require('../agent/cron');
const scheduler = require('../agent/scheduler');
const batch = require('../agent/batch');
const trajectory = require('../agent/trajectory');
const sampling = require('../agent/mcp_sampling');
const loop = require('../agent/modern_loop');
const provider = require('../provider/router');
const localProvider = require('../provider/local');
const http = require('http');
const mcpOauth = require('../agent/mcp_oauth');

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('job store persists lifecycle, steering, checkpoints, and recovery', async () => {
  const job = jobs.create({ type: 'delegate', prompt: 'cek repo', title: 'Cek repo' });
  assert.equal(jobs.get(job.id).state, 'queued');
  const claimed = jobs.claim(job.id, 'worker-a', 1000);
  assert.equal(claimed.ok, true);
  assert.equal(claimed.job.state, 'running');
  assert.equal(jobs.heartbeat(job.id, 'worker-a', 1000).ok, true);
  assert.equal(jobs.steer(job.id, 'fokus ke test').ok, true);
  assert.equal(jobs.takeSteering(job.id)[0].text, 'fokus ke test');
  assert.equal(jobs.takeSteering(job.id).length, 0);
  jobs.checkpoint(job.id, { step: 2, messages: [{ role: 'user', content: 'lanjut' }] });
  assert.equal(jobs.get(job.id).checkpoint.step, 2);
  assert.equal(jobs.release(job.id, 'worker-a', 'done', { result: 'ok' }).job.state, 'done');

  const stale = jobs.create({ type: 'delegate', prompt: 'stale' });
  jobs.claim(stale.id, 'worker-b', 1);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const recovered = jobs.recover();
  assert.equal(recovered.some((item) => item.id === stale.id), true);
  assert.equal(jobs.get(stale.id).state, 'queued');
});

test('cron parses expressions, timezones, and scheduler integration', () => {
  assert.equal(cron.next('*/5 * * * *', new Date('2026-12-11T07:02:00Z'), 'UTC').toISOString(), '2026-12-11T07:05:00.000Z');
  const jakarta = cron.next('0 9 * * *', new Date('2026-12-11T00:00:00Z'), 'Asia/Jakarta');
  assert.equal(jakarta.toISOString(), '2026-12-11T02:00:00.000Z');
  assert.equal(cron.matches('0 0 1 * 1', new Date('2026-12-01T00:00:00Z'), 'UTC'), true);
  const parsed = scheduler.parse('*/10 * * * *');
  assert.equal(parsed.type, 'cron');
  assert.equal(scheduler.nextRun(parsed, Date.parse('2026-12-11T07:01:00Z')), Date.parse('2026-12-11T07:10:00Z'));
});

test('kanban enforces dependencies, claims, review, and artifacts', () => {
  const first = kanban.create({ title: 'Pertama', prompt: 'kerjakan pertama' });
  const second = kanban.create({ title: 'Kedua', prompt: 'kerjakan kedua', deps: [first.card.id] });
  assert.equal(kanban.claim(second.card.id, 'worker').ok, false);
  const claimed = kanban.claim(first.card.id, 'worker');
  assert.equal(claimed.ok, true);
  assert.equal(kanban.claim(first.card.id, 'worker-2').ok, false);
  kanban.update(first.card.id, { column: 'review' });
  assert.equal(kanban.review(first.card.id, 'approve').card.column, 'done');
  assert.equal(kanban.claim(second.card.id, 'worker').ok, true);
  kanban.addArtifact(second.card.id, 'dist/out.txt');
  assert.deepEqual(kanban.get(second.card.id).artifacts, ['dist/out.txt']);
  assert.equal(kanban.board().columns.done, 1);
});

test('delegation creates durable jobs and exposes status/transcript', () => {
  const result = delegation.enqueue('subtask kecil', { title: 'Subtask' });
  assert.equal(result.ok, true);
  assert.equal(result.job.state, 'queued');
  assert.equal(delegation.steer(result.job.id, 'jangan ubah file').ok, true);
  assert.equal(delegation.transcript(result.job.id).some((item) => item.type === 'steer'), true);
  assert.equal(delegation.cancel(result.job.id).ok, true);
  assert.equal(jobs.get(result.job.id).state, 'cancelled');
  assert.equal(delegation.status().jobs.some((job) => job.id === result.job.id), true);
});

test('batch evaluation and trajectory redaction work locally', () => {
  const result = batch.evaluate([
    { jobId: 'a', ok: true, output: 'hasil bagus token sk-abcdefghijklmnop' },
    { jobId: 'b', ok: false, output: 'gagal' },
  ], { contains: 'hasil', minLength: 5 });
  assert.equal(result.total, 2);
  assert.equal(result.passed, 1);
  trajectory.append('run-1', { type: 'tool', output: 'API_KEY=sk-abcdefghijklmnop' });
  const entries = trajectory.read('run-1');
  assert.equal(entries.length, 1);
  assert.equal(JSON.stringify(entries).includes('sk-abcdefghijklmnop'), false);
  assert.equal(trajectory.compress('run-1').after > 0, true);
});

test('MCP sampling is opt-in and reports approval requirements', async () => {
  const disabled = await sampling.handle({ params: { messages: [{ role: 'user', content: 'hi' }] } }, {});
  assert.equal(disabled.ok, false);
  assert.match(disabled.error, /dinonaktifkan/);
  const approval = await sampling.handle({ params: { messages: [{ role: 'user', content: 'hi' }] } }, { sampling: { enabled: true } });
  assert.equal(approval.ok, false);
  assert.match(approval.error, /approval/);
});


test('native loop consumes steering and persists a resume checkpoint', async () => {
  const originalChat = provider.chat;
  const originalSupports = provider.supportsNativeTools;
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-steer-'));
  fs.writeFileSync(path.join(workspace, 'a.txt'), 'alpha');
  let calls = 0;
  let steeringSent = false;
  const checkpoints = [];
  provider.supportsNativeTools = () => true;
  provider.chat = async (messages) => {
    calls += 1;
    if (calls === 1) {
      assert.ok(messages.some((message) => String(message.content || '').includes('[STEERING] fokus ke test')));
      return { content: null, message: {}, tool_calls: [{ id: 'r1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }] };
    }
    return { content: 'alpha sudah dibaca.', tool_calls: [], message: {} };
  };
  try {
    const result = await loop.run('Baca a.txt lalu jelaskan isinya.', {
      workspace,
      maxSteps: 3,
      onCheckpoint: (value) => checkpoints.push(value),
      takeSteering: () => {
        if (steeringSent) return [];
        steeringSent = true;
        return [{ text: 'fokus ke test' }];
      },
    });
    assert.equal(result.success, true);
    assert.ok(checkpoints.some((item) => item.messages?.some((message) => String(message.content || '').includes('[STEERING]'))));
    assert.ok(checkpoints.some((item) => item.step >= 1 && item.observations?.some((obs) => obs.tool === 'read_file')));
  } finally {
    provider.chat = originalChat;
    provider.supportsNativeTools = originalSupports;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});


test('local OpenAI-compatible provider supports chat and streaming', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'local-model' }] }));
      return;
    }
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const payload = JSON.parse(body);
      if (payload.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"halo"}}]}\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: 'local-model', choices: [{ message: { role: 'assistant', content: 'halo lokal' } }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const previousUrl = process.env.EXELYN_LLM_URL;
  const previousModel = process.env.EXELYN_LLM_MODEL;
  process.env.EXELYN_LLM_URL = `http://127.0.0.1:${server.address().port}/v1`;
  process.env.EXELYN_LLM_MODEL = 'local-model';
  try {
    const result = await localProvider.chat([{ role: 'user', content: 'halo' }]);
    assert.equal(result.content, 'halo lokal');
    let streamed = '';
    const streamResult = await localProvider.chatStream([{ role: 'user', content: 'halo' }], {}, (delta) => { streamed += delta; });
    assert.equal(streamed, 'halo');
    assert.equal(streamResult.content, 'halo');
    const health = await localProvider.health();
    assert.equal(health.ok, true);
  } finally {
    if (previousUrl == null) delete process.env.EXELYN_LLM_URL;
    else process.env.EXELYN_LLM_URL = previousUrl;
    if (previousModel == null) delete process.env.EXELYN_LLM_MODEL;
    else process.env.EXELYN_LLM_MODEL = previousModel;
    await new Promise((resolve) => server.close(resolve));
  }
});


test('batch runner executes real jobs and persists evaluable results', async () => {
  const originalChat = provider.chat;
  const originalCall = provider.call;
  const originalSupports = provider.supportsNativeTools;
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-batch-'));
  provider.supportsNativeTools = () => true;
  provider.chat = async () => ({ content: 'ok hasil', tool_calls: [], message: {} });
  provider.call = async () => '{"action":"final","answer":"ok hasil"}';
  try {
    const result = await batch.run(['batch satu', 'batch dua'], { concurrency: 2, maxSteps: 1, workspace });
    assert.equal(result.total, 2);
    assert.equal(result.passed, 2);
    assert.ok(fs.existsSync(path.join(batch.RESULT_DIR, `${result.runId}.json`)));
    const evaluated = batch.evaluateRun(result.runId, { contains: 'ok', minLength: 2 });
    assert.equal(evaluated.passed, 2);
  } finally {
    provider.chat = originalChat;
    provider.call = originalCall;
    provider.supportsNativeTools = originalSupports;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});


test('delegation and Kanban workers complete durable work', async () => {
  const originalChat = provider.chat;
  const originalCall = provider.call;
  const originalSupports = provider.supportsNativeTools;
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-workers-'));
  provider.supportsNativeTools = () => true;
  provider.chat = async () => ({ content: 'selesai', tool_calls: [], message: {} });
  provider.call = async () => '{"action":"final","answer":"selesai"}';
  try {
    const queued = delegation.enqueue('kerjakan tugas kecil', { workspace, maxSteps: 1 });
    const jobResult = await delegation.runJob(queued.job.id, { workspace, maxSteps: 1 });
    assert.equal(jobResult.ok, true);
    assert.equal(jobs.get(queued.job.id).state, 'done');

    const card = kanban.create({ title: 'Card uji', prompt: 'kerjakan card', workspace });
    const cardResult = await kanban.runCard(card.card.id, { workspace, isolate: false, maxSteps: 1 });
    assert.equal(cardResult.ok, true);
    assert.equal(kanban.get(card.card.id).column, 'review');
  } finally {
    provider.chat = originalChat;
    provider.call = originalCall;
    provider.supportsNativeTools = originalSupports;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});


test('delegated workers auto-approve tools because they have no approval UI', async () => {
  const loop = require('../agent/modern_loop');
  const originalRun = loop.run;
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-worker-approval-'));
  let captured = null;
  loop.run = async (prompt, ctx) => {
    captured = ctx;
    return { success: true, output: 'ok', savedFiles: [] };
  };
  try {
    const queued = delegation.enqueue('tulis file', { workspace, maxSteps: 1 });
    const result = await delegation.runJob(queued.job.id, { workspace, maxSteps: 1 });
    assert.equal(result.ok, true);
    assert.equal(captured.autoApprove, true);
    assert.equal(captured.approvalMode, 'auto');
  } finally {
    loop.run = originalRun;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('Kanban commits worktree changes before review so merge keeps the work', async () => {
  const { execFileSync } = require('child_process');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-kanban-git-'));
  execFileSync('git', ['init', '-q'], { cwd: base });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: base });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: base });
  fs.writeFileSync(path.join(base, 'app.js'), 'export const value = 1;\n');
  execFileSync('git', ['add', '.'], { cwd: base });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: base });
  const originalRun = loop.run;
  loop.run = async (prompt, ctx) => {
    fs.writeFileSync(path.join(ctx.workspace, 'app.js'), 'export const value = 2;\n');
    return { success: true, output: 'ok', savedFiles: ['app.js'] };
  };
  try {
    const card = kanban.create({ title: 'Ubah nilai', prompt: 'ubah nilai', baseWorkspace: base });
    const result = await kanban.runCard(card.card.id, { isolate: true, maxSteps: 1 });
    assert.equal(result.ok, true);
    assert.match(kanban.get(card.card.id).reviewNotes, /^commit [0-9a-f]+$/);
    const merged = kanban.merge(card.card.id, { cwd: base });
    assert.equal(merged.ok, true);
    assert.match(fs.readFileSync(path.join(base, 'app.js'), 'utf8'), /value = 2/);
  } finally {
    loop.run = originalRun;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a queued job resumes from its checkpoint messages', async () => {
  const originalChat = provider.chat;
  const originalCall = provider.call;
  const originalSupports = provider.supportsNativeTools;
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-resume-'));
  const job = jobs.create({ type: 'delegate', prompt: 'lanjutkan pekerjaan', workspace, maxAttempts: 3 });
  jobs.claim(job.id, 'worker-resume', 1000);
  jobs.checkpoint(job.id, { step: 1, messages: [{ role: 'user', content: 'konteks sebelumnya' }] });
  jobs.release(job.id, 'worker-resume', 'queued');
  let sawResume = false;
  provider.supportsNativeTools = () => true;
  provider.chat = async (messages) => {
    sawResume = messages.some((message) => String(message.content || '').includes('konteks sebelumnya'));
    return { content: 'lanjutan selesai', tool_calls: [], message: {} };
  };
  provider.call = async () => '{"action":"final","answer":"lanjutan selesai"}';
  try {
    const result = await delegation.runJob(job.id, { workspace, maxSteps: 3 });
    assert.equal(result.ok, true);
    assert.equal(sawResume, true);
    assert.equal(jobs.get(job.id).state, 'done');
  } finally {
    provider.chat = originalChat;
    provider.call = originalCall;
    provider.supportsNativeTools = originalSupports;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});


test('MCP sampling calls the active model when enabled', async () => {
  const originalCall = provider.call;
  provider.call = async (prompt, options) => {
    assert.match(prompt, /user: halo/);
    assert.equal(options.systemPrompt, 'aturan');
    return 'jawaban sampling';
  };
  try {
    const result = await sampling.handle({
      params: { messages: [{ role: 'system', content: 'aturan' }, { role: 'user', content: 'halo' }], maxTokens: 64 },
    }, { sampling: { enabled: true, requireApproval: false, maxTokens: 128 } }, { server: 'test' });
    assert.equal(result.ok, true);
    assert.equal(result.result.content.text, 'jawaban sampling');
    assert.equal(result.result.role, 'assistant');
  } finally {
    provider.call = originalCall;
  }
});


test('MCP OAuth fetches and caches a bearer token', async () => {
  let tokenCalls = 0;
  const server = http.createServer((req, res) => {
    tokenCalls += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ access_token: 'token-uji', expires_in: 3600 }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const config = { oauth: { tokenUrl: `http://127.0.0.1:${server.address().port}/token`, clientId: 'client', clientSecret: 'secret' } };
    const first = await mcpOauth.headers(config);
    const second = await mcpOauth.headers(config);
    assert.equal(first.Authorization, 'Bearer token-uji');
    assert.equal(second.Authorization, 'Bearer token-uji');
    assert.equal(tokenCalls, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('autonomy engine starts workers and reports a consolidated status', () => {
  const engine = require('../agent/autonomy/engine');
  const started = engine.start({ schedulerIntervalMs: 60000 });
  assert.equal(started.ok, true);
  const status = engine.status();
  assert.equal(status.started, true);
  assert.equal(typeof status.jobs.total, 'number');
  assert.match(engine.format(status), /Autonomy engine/);
  engine.stop();
});
