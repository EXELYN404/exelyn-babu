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

function request(url, { method = 'GET', headers = {}, body = null, timeoutMs = 15000 } = {}) {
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
        if (res.statusCode < 200 || res.statusCode >= 300) {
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
  return name ? process.env[name] || '' : '';
}

function openBrowser(url) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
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
  const interval = Math.max(2, Number(json.interval || 5)) * 1000;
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
    });
    if (token.access_token) {
      vault.setOAuth(providerId, token);
      return { ok: true, provider: providerId, token: token.access_token, raw: token };
    }
    if (token.error && token.error !== 'authorization_pending' && token.error !== 'slow_down') {
      throw new Error(token.error_description || token.error);
    }
  }
  throw new Error('OAuth device flow timeout.');
}

async function startPkceFlow(providerId, options = {}) {
  const provider = providerOAuth(providerId);
  const id = clientId(provider);
  if (!id) throw new Error(`${provider.oauth.clientIdEnv} belum di-set untuk OAuth ${provider.name}.`);
  const { verifier, challenge } = pkcePair();
  const stateValue = state();
  const port = Number(options.port || 0);
  let redirectUri = options.redirectUri;
  let server;
  if (!redirectUri) {
    server = http.createServer();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    redirectUri = `http://127.0.0.1:${server.address().port}/oauth/callback`;
  }
  const url = new URL(provider.oauth.authorizeUrl);
  url.searchParams.set('client_id', id);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', stateValue);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (provider.oauth.scopes) url.searchParams.set('scope', provider.oauth.scopes);

  const waitForCode = server
    ? new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('OAuth PKCE timeout.')), options.timeoutMs || 300000);
      server.on('request', (req, res) => {
        const callback = new URL(req.url, redirectUri);
        if (callback.pathname !== '/oauth/callback') {
          res.writeHead(404).end('Not found');
          return;
        }
        const error = callback.searchParams.get('error');
        const code = callback.searchParams.get('code');
        const returnedState = callback.searchParams.get('state');
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><body style="font-family:sans-serif;background:#131a26;color:#e2e8f0"><h2 style="color:#47e4d5">OAuth selesai. Kembali ke terminal.</h2></body></html>');
        clearTimeout(timer);
        server.close();
        if (error) reject(new Error(error));
        else if (returnedState !== stateValue) reject(new Error('OAuth state mismatch.'));
        else resolve(code);
      });
    })
    : null;

  if (options.onCode) options.onCode({ verification_uri: url.toString(), user_code: '' });
  if (options.openBrowser !== false) openBrowser(url.toString());
  if (!server) return { ok: false, url: url.toString(), verifier, redirectUri, message: 'Buka URL OAuth lalu tukar code secara manual.' };

  const code = await waitForCode;
  const token = await request(provider.oauth.tokenUrl, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({
      client_id: id,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  if (!token.access_token) throw new Error('OAuth tidak mengembalikan access token.');
  vault.setOAuth(providerId, token);
  return { ok: true, provider: providerId, token: token.access_token, raw: token };
}

async function authorize(providerId, options = {}) {
  const provider = providerOAuth(providerId);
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
  throw new Error(`${provider.name} tidak mendukung OAuth resmi. Gunakan API key.`);
}

module.exports = {
  pkcePair,
  state,
  request,
  form,
  openBrowser,
  githubCliToken,
  startDeviceFlow,
  startPkceFlow,
  authorize,
};
