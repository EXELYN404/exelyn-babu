'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-oauth-'));
process.env.EXELYN_HOME = home;
process.env.EXELYN_PROVIDER_VAULT = path.join(home, 'providers.json');
process.env.HF_CLIENT_ID = 'hf-test-client';
delete process.env.HF_CLIENT_SECRET;
delete process.env.OPENROUTER_CLIENT_ID;

const oauth = require('../provider/oauth');
const registry = require('../provider/registry');
const vault = require('../provider/vault');

function captureServer(handler, response = { ok: true }) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        handler({ req, body });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(response));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('OpenRouter authorization uses callback_url and PKCE without a client id', () => {
  const url = new URL(oauth.buildAuthorizeUrl('openrouter', {
    redirectUri: 'http://localhost:4567/oauth/callback',
    state: 'state-1',
    challenge: 'challenge-1',
  }));
  assert.equal(url.origin + url.pathname, 'https://openrouter.ai/auth');
  assert.equal(url.searchParams.get('callback_url'), 'http://localhost:4567/oauth/callback');
  assert.equal(url.searchParams.get('code_challenge'), 'challenge-1');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('client_id'), null);
  assert.equal(url.searchParams.get('response_type'), null);
});

test('Hugging Face authorization requests inference-api with PKCE', () => {
  const url = new URL(oauth.buildAuthorizeUrl('huggingface', {
    redirectUri: 'http://localhost:4567/oauth/callback',
    state: 'state-2',
    challenge: 'challenge-2',
  }));
  assert.equal(url.origin + url.pathname, 'https://huggingface.co/oauth/authorize');
  assert.equal(url.searchParams.get('client_id'), 'hf-test-client');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:4567/oauth/callback');
  assert.equal(url.searchParams.get('scope'), 'openid profile inference-api');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
});

test('OpenRouter code exchange sends the documented JSON body and stores the key encrypted', async () => {
  let captured = null;
  const server = await captureServer(({ req, body }) => {
    captured = { contentType: req.headers['content-type'], body: JSON.parse(body) };
  }, { key: 'key-from-server' });
  const original = registry.get('openrouter').oauth.tokenUrl;
  registry.get('openrouter').oauth.tokenUrl = `http://127.0.0.1:${server.address().port}/api/v1/auth/keys`;
  try {
    const result = await oauth.exchangeCode('openrouter', {
      code: 'code-1',
      verifier: 'verifier-1',
      redirectUri: 'http://localhost:4567/oauth/callback',
    });
    assert.equal(result.ok, true);
    assert.equal(result.token, 'key-from-server');
    assert.equal(captured.contentType, 'application/json');
    assert.deepEqual(captured.body, {
      code: 'code-1',
      code_verifier: 'verifier-1',
      code_challenge_method: 'S256',
    });
    assert.equal(vault.getKey('openrouter'), 'key-from-server');
    assert.equal(vault.get('openrouter').auth, 'oauth');
    assert.doesNotMatch(fs.readFileSync(vault.FILE, 'utf8'), /key-from-server/);
  } finally {
    registry.get('openrouter').oauth.tokenUrl = original;
    server.close();
  }
});

test('Hugging Face code exchange uses form fields and stores the access token', async () => {
  let captured = null;
  const server = await captureServer(({ req, body }) => {
    captured = { contentType: req.headers['content-type'], body: new URLSearchParams(body) };
  }, { access_token: 'hf-access-token' });
  const original = registry.get('huggingface').oauth.tokenUrl;
  registry.get('huggingface').oauth.tokenUrl = `http://127.0.0.1:${server.address().port}/oauth/token`;
  try {
    const result = await oauth.exchangeCode('huggingface', {
      code: 'code-2',
      verifier: 'verifier-2',
      redirectUri: 'http://localhost:4567/oauth/callback',
    });
    assert.equal(result.ok, true);
    assert.equal(result.token, 'hf-access-token');
    assert.equal(captured.contentType, 'application/x-www-form-urlencoded');
    assert.equal(captured.body.get('grant_type'), 'authorization_code');
    assert.equal(captured.body.get('client_id'), 'hf-test-client');
    assert.equal(captured.body.get('code_verifier'), 'verifier-2');
    assert.equal(vault.getKey('huggingface'), 'hf-access-token');
  } finally {
    registry.get('huggingface').oauth.tokenUrl = original;
    server.close();
  }
});

test('PKCE callback server validates state and exchanges the code end to end', async () => {
  let tokenBody = null;
  const tokenServer = await captureServer(({ body }) => {
    tokenBody = JSON.parse(body);
  }, { key: 'flow-key' });
  const originalTokenUrl = registry.get('openrouter').oauth.tokenUrl;
  const originalAuthorizeUrl = registry.get('openrouter').oauth.authorizeUrl;
  registry.get('openrouter').oauth.tokenUrl = `http://127.0.0.1:${tokenServer.address().port}/api/v1/auth/keys`;
  registry.get('openrouter').oauth.authorizeUrl = 'http://127.0.0.1:9/auth';
  let authorization = null;
  try {
    const flow = oauth.startPkceFlow('openrouter', {
      openBrowser: false,
      timeoutMs: 3000,
      onCode: (info) => { authorization = new URL(info.verification_uri); },
    });
    for (let i = 0; i < 40 && !authorization; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(authorization, 'authorization URL was not produced');
    const callback = new URL(authorization.searchParams.get('callback_url'));
    const state = authorization.searchParams.get('state');
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    const callbackUrl = new URL(callback);
    callbackUrl.searchParams.set('code', 'flow-code');
    callbackUrl.searchParams.set('state', state);
    await new Promise((resolve, reject) => {
      http.get(callbackUrl, (res) => {
        res.resume();
        res.on('end', resolve);
      }).on('error', reject);
    });
    const result = await flow;
    assert.equal(result.ok, true);
    assert.equal(result.token, 'flow-key');
    assert.equal(tokenBody.code, 'flow-code');
    assert.equal(tokenBody.code_challenge_method, 'S256');
    assert.equal(tokenBody.code_verifier.length >= 43, true);
    assert.equal(vault.getKey('openrouter'), 'flow-key');
  } finally {
    registry.get('openrouter').oauth.tokenUrl = originalTokenUrl;
    registry.get('openrouter').oauth.authorizeUrl = originalAuthorizeUrl;
    tokenServer.close();
  }
});

test('refresh exchanges a stored refresh token and rotates it', async () => {
  let captured = null;
  const server = await captureServer(({ body }) => {
    captured = new URLSearchParams(body);
  }, { access_token: 'refreshed-token', refresh_token: 'rotated-refresh' });
  const original = registry.get('huggingface').oauth.tokenUrl;
  registry.get('huggingface').oauth.tokenUrl = `http://127.0.0.1:${server.address().port}/oauth/token`;
  vault.setOAuth('huggingface', { access_token: 'old-token', refresh_token: 'old-refresh' });
  try {
    const result = await oauth.refresh('huggingface');
    assert.equal(result.ok, true);
    assert.equal(result.token, 'refreshed-token');
    assert.equal(captured.get('grant_type'), 'refresh_token');
    assert.equal(captured.get('refresh_token'), 'old-refresh');
    assert.equal(captured.get('client_id'), 'hf-test-client');
    assert.equal(vault.getKey('huggingface'), 'refreshed-token');
    assert.equal(vault.get('huggingface').oauth.refreshToken, 'rotated-refresh');
  } finally {
    registry.get('huggingface').oauth.tokenUrl = original;
    server.close();
  }
});

test('Hugging Face works without per-user env because the public client id is bundled', () => {
  const previous = process.env.HF_CLIENT_ID;
  delete process.env.HF_CLIENT_ID;
  try {
    const url = new URL(oauth.buildAuthorizeUrl('huggingface', {
      redirectUri: 'http://localhost:4567/oauth/callback',
      state: 'state-3',
      challenge: 'challenge-3',
    }));
    assert.equal(url.searchParams.get('client_id'), registry.get('huggingface').oauth.defaultClientId);
    assert.equal(url.searchParams.get('scope'), 'openid profile inference-api');
  } finally {
    process.env.HF_CLIENT_ID = previous;
  }
});
