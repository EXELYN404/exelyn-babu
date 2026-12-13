'use strict';

const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { spawn, execFileSync } = require('child_process');
const registry = require('./registry');
const vault = require('./vault');

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pkcePair() {
  const verifier = base64url(crypto.randomBytes(48));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge, method: 'S256' };
}

function state() {
  return base64url(crypto.randomBytes(24));
}

function request(url, { method = 'GET', headers = {}, body = null, timeoutMs = 15000, allowError = false } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const lib = target.protocol === 'http:' ? http : https;
    const req = lib.request({
      hostname: target.hostname,
      port: target.port || undefined,
      path: `${target.pathname}${target.search}`,
      method,
      headers,
    }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch {}
        if ((res.statusCode < 200 || res.statusCode >= 300) && !allowError) {
          const detail = json?.error_description || json?.error?.message || json?.error || raw.slice(0, 240);
          reject(new Error(`OAuth HTTP ${res.statusCode}: ${detail}`));
          return;
        }
        resolve(json || raw);
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('OAuth timeout')));
    if (body) req.write(body);
    req.end();
  });
}

function form(data) {
  return new URLSearchParams(data).toString();
}

function providerOAuth(providerId) {
  const provider = registry.get(providerId);
  if (!provider?.oauth) throw new Error(`Provider ${providerId} tidak punya konfigurasi OAuth.`);
  return provider;
}

function clientId(provider) {
  const name = provider.oauth.clientIdEnv;
  const configured = name ? process.env[name] || '' : '';
  return configured || provider.oauth.defaultClientId || '';
}

function clientSecret(provider) {
  const name = provider.oauth.clientSecretEnv;
  return name ? process.env[name] || '' : '';
}

function openBrowser(url) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function githubCliToken() {
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function buildAuthorizeUrl(providerId, options = {}) {
  const provider = providerOAuth(providerId);
  const url = new URL(provider.oauth.authorizeUrl);
  const id = options.clientId ?? clientId(provider);
  const redirectUri = options.redirectUri || '';
  const params = new URLSearchParams();

  if (provider.oauth.includeClientId !== false) {
    if (!id) throw new Error(`${provider.oauth.clientIdEnv || 'Client ID'} belum di-set untuk OAuth ${provider.name}.`);
    params.set('client_id', id);
  }
  if (provider.oauth.includeResponseType !== false) params.set('response_type', 'code');
  if (redirectUri) {
    if (provider.oauth.callbackParam) params.set(provider.oauth.callbackParam, redirectUri);
    else params.set('redirect_uri', redirectUri);
  }
  if (options.state) params.set('state', options.state);
  if (options.challenge) {
    params.set('code_challenge', options.challenge);
    params.set('code_challenge_method', options.method || 'S256');
  }
  if (provider.oauth.scopes) params.set('scope', provider.oauth.scopes);
  if (provider.oauth.keyLabel) params.set('key_label', provider.oauth.keyLabel);
  for (const [key, value] of Object.entries(provider.oauth.authorizeParams || {})) {
    if (value != null && value !== '') params.set(key, String(value));
  }
  for (const [key, value] of params) url.searchParams.set(key, value);
  return url.toString();
}

function tokenRequest(provider, data) {
  const headers = { Accept: 'application/json' };
  let body;
  if (provider.oauth.tokenFormat === 'json') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(data);
  } else {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = form(data);
  }
  const secret = clientSecret(provider);
  if (secret) {
    headers.Authorization = `Basic ${Buffer.from(`${data.client_id || ''}:${secret}`).toString('base64')}`;
  }
  return request(provider.oauth.tokenUrl, { method: 'POST', headers, body });
}

function tokenValue(provider, token) {
  const field = provider.oauth.tokenField || 'access_token';
  return token?.[field] || token?.access_token || token?.key || '';
}

async function exchangeCode(providerId, { code, verifier = '', redirectUri = '' } = {}) {
  const provider = providerOAuth(providerId);
  if (!code) throw new Error('OAuth code kosong.');
  const data = provider.oauth.tokenStyle === 'openrouter'
    ? { code, code_verifier: verifier, code_challenge_method: 'S256' }
    : { code, grant_type: 'authorization_code', redirect_uri: redirectUri };
  if (provider.oauth.tokenStyle !== 'openrouter') {
    const id = clientId(provider);
    if (id) data.client_id = id;
    if (verifier) data.code_verifier = verifier;
    const secret = clientSecret(provider);
    if (secret) data.client_secret = secret;
  }
  const token = await tokenRequest(provider, data);
  const value = tokenValue(provider, token);
  if (!value) throw new Error('OAuth tidak mengembalikan access token.');
  vault.setOAuth(providerId, { ...token, access_token: value });
  return { ok: true, provider: providerId, token: value, raw: token };
}

async function refresh(providerId, refreshToken = '') {
  const provider = providerOAuth(providerId);
  const stored = vault.get(providerId);
  const token = refreshToken || stored?.oauth?.refreshToken || '';
  if (!token) throw new Error('Refresh token tidak tersedia. Jalankan OAuth ulang.');
  const data = { grant_type: 'refresh_token', refresh_token: token };
  if (provider.oauth.tokenStyle !== 'openrouter') {
    const id = clientId(provider);
    if (id) data.client_id = id;
    const secret = clientSecret(provider);
    if (secret) data.client_secret = secret;
  }
  const response = await tokenRequest(provider, data);
  const value = tokenValue(provider, response);
  if (!value) throw new Error('Refresh OAuth tidak mengembalikan access token.');
  vault.setOAuth(providerId, { ...response, access_token: value, refresh_token: response.refresh_token || token });
  return { ok: true, provider: providerId, token: value, raw: response };
}

async function startDeviceFlow(providerId, options = {}) {
  const provider = providerOAuth(providerId);
  const id = clientId(provider);
  if (!id) throw new Error(`${provider.oauth.clientIdEnv} belum di-set untuk OAuth ${provider.name}.`);
  const json = await request(provider.oauth.deviceCodeUrl, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ client_id: id, scope: provider.oauth.scopes || '' }),
  });
  if (options.onCode) options.onCode(json);
  let interval = Math.max(2, Number(json.interval || 5)) * 1000;
  const deadline = Date.now() + (options.timeoutMs || 300000);
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, interval));
    const token = await request(provider.oauth.tokenUrl, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({
        client_id: id,
        device_code: json.device_code,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
      allowError: true,
    });
    const value = tokenValue(provider, token);
    if (value) {
      vault.setOAuth(providerId, { ...token, access_token: value });
      return { ok: true, provider: providerId, token: value, raw: token };
    }
    if (token.error === 'slow_down') {
      interval = Math.max(interval + 5000, Number(token.interval || 0) * 1000);
      continue;
    }
    if (token.error && token.error !== 'authorization_pending') {
      throw new Error(token.error_description || token.error);
    }
  }
  throw new Error('OAuth device flow timeout.');
}

async function startCodeFlow(providerId, options = {}) {
  const provider = providerOAuth(providerId);
  const id = clientId(provider);
  if (provider.oauth.includeClientId !== false && !id) {
    throw new Error(`${provider.oauth.clientIdEnv} belum di-set untuk OAuth ${provider.name}.`);
  }
  const pair = options.pkce === false ? null : pkcePair();
  const stateValue = state();
  const path = provider.oauth.callbackPath || '/oauth/callback';
  let server;
  let redirectUri = options.redirectUri || '';
  if (!redirectUri && !options.headless) {
    server = http.createServer();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(Number(options.port || 0), '127.0.0.1', resolve);
    });
    redirectUri = `http://localhost:${server.address().port}${path}`;
  }
  const url = buildAuthorizeUrl(providerId, {
    redirectUri,
    state: stateValue,
    challenge: pair?.challenge,
    method: pair?.method,
  });
  if (options.onCode) {
    options.onCode({ verification_uri: url, verification_url: url, authorization_url: url, user_code: '' });
  }
  if (options.openBrowser !== false) openBrowser(url);
  if (options.headless || !server) {
    return {
      ok: false,
      url,
      verifier: pair?.verifier || '',
      redirectUri,
      state: stateValue,
      message: 'Buka URL OAuth lalu tukar code secara manual.',
    };
  }

  const waitForCode = new Promise((resolve, reject) => {
    let done = false;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { server.close(); } catch {}
      if (err) reject(err);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error('OAuth PKCE timeout.')), options.timeoutMs || 300000);
    server.on('request', (req, res) => {
      const callback = new URL(req.url, redirectUri);
      if (callback.pathname !== path) {
        res.writeHead(404).end('Not found');
        return;
      }
      const error = callback.searchParams.get('error');
      const code = callback.searchParams.get('code');
      const returnedState = callback.searchParams.get('state');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body style="font-family:sans-serif;background:#131a26;color:#e2e8f0"><h2 style="color:#47e4d5">OAuth selesai. Kembali ke terminal.</h2></body></html>');
      if (error) finish(new Error(error));
      else if (returnedState !== stateValue) finish(new Error('OAuth state mismatch.'));
      else if (!code) finish(new Error('OAuth tidak mengembalikan code.'));
      else finish(null, code);
    });
  });

  const code = await waitForCode;
  return exchangeCode(providerId, { code, verifier: pair?.verifier || '', redirectUri });
}

async function startPkceFlow(providerId, options = {}) {
  return startCodeFlow(providerId, { ...options, pkce: true });
}

async function startWebFlow(providerId, options = {}) {
  return startCodeFlow(providerId, { ...options, pkce: false });
}

async function authorize(providerId, options = {}) {
  const provider = providerOAuth(providerId);
  if (provider.retired) throw new Error(provider.retiredMessage || `${provider.name} sudah tidak tersedia.`);
  if (provider.oauth.ghCli) {
    const token = githubCliToken();
    if (token) {
      vault.setOAuth(providerId, { access_token: token });
      return { ok: true, provider: providerId, token, source: 'gh-cli' };
    }
  }
  if (provider.auth.includes('oauthPkce') && provider.oauth.authorizeUrl) {
    return startPkceFlow(providerId, options);
  }
  if (provider.auth.includes('oauthDevice') && provider.oauth.deviceCodeUrl) {
    return startDeviceFlow(providerId, options);
  }
  if (provider.auth.includes('oauthWeb') && provider.oauth.authorizeUrl) {
    return startWebFlow(providerId, options);
  }
  throw new Error(`${provider.name} tidak mendukung OAuth resmi. Gunakan API key.`);
}

module.exports = {
  pkcePair,
  state,
  request,
  form,
  openBrowser,
  githubCliToken,
  buildAuthorizeUrl,
  exchangeCode,
  refresh,
  startDeviceFlow,
  startCodeFlow,
  startPkceFlow,
  startWebFlow,
  authorize,
};
