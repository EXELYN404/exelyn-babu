'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { cacheTiers } = require('../agent/system_prompt');

test('prompt cache tiers keep a stable prefix and a separate dynamic suffix', () => {
  const first = cacheTiers({ role: 'agent', mode: 'build', extra: 'turn one' });
  const second = cacheTiers({ role: 'agent', mode: 'build', extra: 'turn two' });
  assert.equal(first.stable, second.stable);
  assert.equal(first.fingerprint, second.fingerprint);
  assert.notEqual(first.dynamic, second.dynamic);
  assert.match(first.stable, /Tool-use enforcement/);
  assert.doesNotMatch(first.stable, /turn one/);
  assert.match(first.dynamic, /turn one/);
});

test('session index builds, searches, pages, and updates incrementally', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-index-'));
  process.env.EXELYN_SESSIONS_DIR = root;
  fs.mkdirSync(path.join(root, 'sessions'), { recursive: true });
  const write = (id, title, messages) => fs.writeFileSync(
    path.join(root, 'sessions', `${id}.json`),
    JSON.stringify({ id, title, messages, updatedAt: new Date().toISOString() })
  );
  write('s1', 'Fix login bug', [
    { role: 'user', content: 'login token expired after refresh' },
    { role: 'assistant', content: 'patched the session refresh path' },
  ]);
  write('s2', 'Deploy notes', [{ role: 'user', content: 'deploy the login service' }]);
  const index = require('../agent/session_index');
  const result = index.search('login token');
  assert.equal(new Set(result.results.map((item) => item.sessionId)).size, 2);
  assert.match(result.results[0].snippet, /login token/i);
  const page = index.search('login', { limit: 1 });
  assert.equal(page.results.length, 1);
  write('s3', 'Cache issue', [{ role: 'user', content: 'login cache is stale' }]);
  const updated = index.search('stale');
  assert.equal(updated.total, 1);
  assert.equal(updated.results[0].sessionId, 's3');
  fs.rmSync(root, { recursive: true, force: true });
});

test('scratch workspace runs a script and deletes only tracked files', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-scratch-'));
  const scratch = require('../agent/workspace_scratch');
  const written = scratch.write('turn-1', workspace, 'check.js', 'console.log(6*7)');
  const untracked = path.join(written.dir, 'keep.txt');
  fs.writeFileSync(untracked, 'keep');
  const run = await scratch.run('turn-1', workspace, 'check.js');
  assert.equal(run.ok, true);
  assert.equal(run.stdout.trim(), '42');
  const cleaned = scratch.cleanup('turn-1', workspace);
  assert.equal(cleaned.removed, 1);
  assert.equal(fs.existsSync(written.path), false);
  assert.equal(fs.existsSync(untracked), true);
  fs.rmSync(workspace, { recursive: true, force: true });
});

test('hooks can block a matching tool without blocking other tools', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-hooks-'));
  fs.writeFileSync(path.join(root, 'guard.json'), JSON.stringify({
    name: 'guard',
    events: ['pre_tool_use'],
    matcher: 'run_command',
    command: 'exit 2',
  }));
  process.env.EXELYN_HOOKS_DIR = root;
  const hooks = require('../agent/hooks');
  const blocked = await hooks.preToolUse('run_command', { command: 'rm -rf /' }, { workspace: root });
  const allowed = await hooks.preToolUse('read_file', { path: 'x' }, { workspace: root });
  assert.equal(blocked.block, true);
  assert.equal(Boolean(allowed.block), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('code exec runs local JavaScript and reports the exit status', async () => {
  const code = require('../agent/code_exec');
  const result = await code.run('console.log(20+22)');
  assert.equal(result.ok, true);
  assert.equal(result.stdout.trim(), '42');
  assert.equal(result.mode, 'local');
});

test('curator seeds its first run and skips inside the interval', async () => {
  const curator = require('../agent/curator');
  const stateFile = curator.STATE_FILE;
  const previous = fs.existsSync(stateFile) ? fs.readFileSync(stateFile, 'utf8') : null;
  try {
    if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
    const now = Date.now();
    const first = await curator.run({ now });
    assert.equal(first.skipped, true);
    assert.match(first.reason, /seeded/);
    const second = await curator.run({ now: now + 1000 });
    assert.equal(second.skipped, true);
    assert.match(second.reason, /interval/);
  } finally {
    if (previous != null) fs.writeFileSync(stateFile, previous);
    else if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
  }
});

test('skill store archives, restores, locks, and enforces read-before-write', () => {
  const skills = require('../agent/skills');
  const store = require('../agent/skill_store');
  const name = `parity-store-${Date.now()}`;
  try {
    const saved = store.save({
      name,
      description: 'Use when testing the skill store.',
      content: `---\nname: ${name}\ndescription: Use when testing the skill store.\n---\n# Store\n\n- one\n`,
    }, { actor: 'agent' });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const slug = saved.skill.slug;
    assert.equal(store.entry(slug).created_by, 'agent');

    const blocked = store.manage({ action: 'patch', name: slug, old_string: '- one', new_string: '- two' }, { actor: 'agent' });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /Read-before-write/);

    const patched = store.manage({ action: 'patch', name: slug, old_string: '- one', new_string: '- two' }, { actor: 'agent', readSkills: new Set([slug]) });
    assert.equal(patched.ok, true, JSON.stringify(patched));
    assert.match(skills.find(slug).body, /- two/);

    store.lock(slug);
    const locked = store.manage({ action: 'patch', name: slug, old_string: '- two', new_string: '- three' }, { actor: 'agent', readSkills: new Set([slug]) });
    assert.equal(locked.ok, false);
    assert.match(locked.error, /terkunci/);
    store.unlock(slug);

    const archived = store.archive(slug, 'test');
    assert.equal(archived.ok, true);
    assert.equal(skills.find(slug), null);
    assert.ok(store.listArchived().includes(slug));
    const restored = store.restore(slug);
    assert.equal(restored.ok, true);
    assert.ok(skills.find(slug));
  } finally {
    const skill = skills.find(name);
    if (skill) skills.remove(skill.slug);
    const archivedName = skills.slugify(name);
    const archivedPath = path.join(store.ARCHIVE_DIR, archivedName);
    if (fs.existsSync(archivedPath)) fs.rmSync(archivedPath, { recursive: true, force: true });
  }
});

test('goal verdict and loop interval parsers reject malformed input', () => {
  const goals = require('../agent/goals');
  const loops = require('../agent/loops');
  assert.deepEqual(goals.parseVerdict('{"verdict":"done","reason":"ok"}'), { verdict: 'done', reason: 'ok', next: '' });
  assert.equal(goals.parseVerdict('not json'), null);
  assert.equal(loops.parseInterval('5m'), 300000);
  assert.equal(loops.parseInterval('30s'), 30000);
  assert.equal(loops.parseInterval('bogus', 1234), 1234);
});

test('background review parses fenced JSON actions', () => {
  const review = require('../agent/background_review');
  const parsed = review.parseReview('```json\n{"memory":[{"action":"add","target":"memory","content":"x"}],"skills":[],"notes":"ok"}\n```');
  assert.equal(parsed.memory.length, 1);
  assert.equal(parsed.notes, 'ok');
  assert.equal(review.parseReview('no json'), null);
});

test('background review stages a review with its read set and can reject it', () => {
  const review = require('../agent/background_review');
  const staged = review.applyActions({ memory: [], skills: [], notes: 'stage' }, { writeApproval: true, readSlugs: ['skill-a'] });
  assert.equal(staged.staged, true);
  const item = review.pending().find((entry) => entry.id === staged.id);
  assert.deepEqual(item.payload.readSlugs, ['skill-a']);
  assert.equal(review.reject(staged.id).ok, true);
  assert.equal(review.pending().some((entry) => entry.id === staged.id), false);
});
