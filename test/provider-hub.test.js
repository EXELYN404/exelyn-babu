'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-provider-'));
process.env.EXELYN_HOME = home;
process.env.EXELYN_PROVIDER_VAULT = path.join(home, 'providers.json');
process.env.EXELYN_PROMPTS_FILE = path.join(home, 'prompts.json');

const registry = require('../provider/registry');
const vault = require('../provider/vault');
const policy = require('../provider/policy');
const oauth = require('../provider/oauth');
const catalog = require('../provider/catalog');
const hub = require('../provider/hub');
const promptLibrary = require('../agent/prompt_library');
const ci = require('../agent/ci');
const compare = require('../agent/compare');

test('registry exposes free-tier, local, and OAuth providers', () => {
  assert.ok(registry.isKnown('openrouter'));
  assert.ok(registry.isKnown('github'));
  assert.ok(registry.isKnown('mistral'));
  assert.ok(registry.isKnown('cerebras'));
  assert.ok(registry.isKnown('custom'));
  assert.ok(registry.get('github').auth.includes('oauthDevice'));
  assert.ok(registry.get('openrouter').auth.includes('oauthPkce'));
  assert.equal(registry.keyName('github'), 'GITHUB_TOKEN');
});

test('vault stores keys with owner-only permissions and masks output', () => {
  vault.setKey('groq', 'gsk_test_1234567890');
  assert.equal(vault.getKey('groq'), 'gsk_test_1234567890');
  const stat = fs.statSync(vault.FILE);
  assert.equal(stat.mode & 0o777, 0o600);
  const item = vault.list().find((entry) => entry.id === 'groq');
  assert.equal(item.hasKey, true);
  assert.match(item.masked, /^gsk_/);
  assert.doesNotMatch(item.masked, /1234567890/);
});

test('free-first policy filters paid models by default', () => {
  const models = [
    { id: 'paid/model', free: false, tools: true },
    { id: 'free/model:free', free: true, tools: true, context: 1000000 },
  ];
  assert.equal(policy.sort(models)[0].id, 'free/model:free');
  assert.equal(policy.canUse(models[0]), false);
  assert.equal(policy.canUse(models[0], { freeOnly: false, allowPaid: true }), true);
});

test('generic model normalization keeps free and capability metadata', () => {
  const model = catalog.normalizeGeneric({
    id: 'free/model:free',
    name: 'Free Model',
    context_length: 128000,
    supports_vision: true,
  }, 'custom', true);
  assert.equal(model.free, true);
  assert.equal(model.context, 128000);
  assert.equal(model.vision, true);
  assert.equal(model.tools, true);
});

test('hub.models shows every model with free models first by default', async () => {
  const original = catalog.fetchModels;
  catalog.fetchModels = async () => [
    { id: 'paid/model', free: false, tools: true, context: 1000 },
    { id: 'free/model:free', free: true, tools: true, context: 1000 },
  ];
  try {
    const list = await hub.models('openrouter');
    assert.deepEqual(list.map((model) => model.id), ['free/model:free', 'paid/model']);
    assert.equal(list[0].provider, 'openrouter');
  } finally {
    catalog.fetchModels = original;
  }
});

test('OAuth PKCE generates a verifier and S256 challenge', () => {
  const pair = oauth.pkcePair();
  assert.equal(pair.method, 'S256');
  assert.ok(pair.verifier.length >= 43);
  assert.equal(pair.challenge, Buffer.from(
    require('crypto').createHash('sha256').update(pair.verifier).digest()
  ).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
});

test('prompt library saves, renders variables, and deletes', () => {
  promptLibrary.save('review', 'Review {{file}} for {{goal}}.');
  assert.equal(promptLibrary.render('review', { file: 'src/a.js', goal: 'bugs' }), 'Review src/a.js for bugs.');
  assert.equal(promptLibrary.list().length, 1);
  assert.equal(promptLibrary.remove('review'), true);
  assert.equal(promptLibrary.list().length, 0);
});

test('CI generator writes a GitHub Actions workflow', () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-ci-'));
  const result = ci.init(workspace);
  assert.equal(result.created, true);
  assert.ok(fs.existsSync(result.file));
  assert.match(fs.readFileSync(result.file, 'utf8'), /npm test/);
});

test('compare formatter reports latency and model names', () => {
  const text = compare.format({
    prompt: 'hi',
    provider: 'openrouter',
    results: [
      { model: 'free/model:free', ok: true, latencyMs: 12, output: 'ok' },
      { model: 'other/model', ok: false, latencyMs: 30, error: 'timeout' },
    ],
  });
  assert.match(text, /free\/model:free · 12ms/);
  assert.match(text, /other\/model · 30ms/);
  assert.match(text, /timeout/);
});

test('vault encrypts secrets at rest while keeping them readable through getKey', () => {
  vault.setKey('cerebras', 'csk_encrypted_test_123');
  const raw = fs.readFileSync(vault.FILE, 'utf8');
  assert.doesNotMatch(raw, /csk_encrypted_test_123/);
  assert.match(raw, /enc:v1:/);
  assert.equal(vault.getKey('cerebras'), 'csk_encrypted_test_123');
  assert.equal(vault.get('cerebras').auth, 'apiKey');
  vault.setOAuth('huggingface', { access_token: 'hf_at_secret', refresh_token: 'hf_rt_secret' });
  const oauthRaw = fs.readFileSync(vault.FILE, 'utf8');
  assert.doesNotMatch(oauthRaw, /hf_at_secret|hf_rt_secret/);
  assert.equal(vault.getKey('huggingface'), 'hf_at_secret');
  assert.equal(vault.get('huggingface').oauth.refreshToken, 'hf_rt_secret');
});

test('GitHub Models is marked retired and cannot be authorized', async () => {
  assert.equal(registry.get('github').retired, true);
  await assert.rejects(() => oauth.authorize('github'), /dihentikan|retired/i);
});
