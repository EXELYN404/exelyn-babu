'use strict';

const cache = new Map();

function keyOf(config = {}) {
  const oauth = config.oauth || {};
  return [oauth.tokenUrl, oauth.clientId, oauth.refreshToken, oauth.scope].join('|');
}

function staticToken(config = {}) {
  const oauth = config.oauth || {};
  if (oauth.token) return String(oauth.token);
  if (oauth.accessToken) return String(oauth.accessToken);
  if (oauth.tokenEnv && process.env[oauth.tokenEnv]) return String(process.env[oauth.tokenEnv]);
  return '';
}

async function fetchToken(config = {}) {
  const oauth = config.oauth || {};
  if (!oauth.tokenUrl || (!oauth.refreshToken && !oauth.clientId)) return '';
  const key = keyOf(config);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now() + 30000) return cached.token;
  const form = new URLSearchParams();
  form.set('grant_type', oauth.refreshToken ? 'refresh_token' : 'client_credentials');
  if (oauth.refreshToken) form.set('refresh_token', String(oauth.refreshToken));
  if (oauth.clientId) form.set('client_id', String(oauth.clientId));
  if (oauth.clientSecret) form.set('client_secret', String(oauth.clientSecret));
  if (oauth.scope) form.set('scope', String(oauth.scope));
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  if (oauth.basic === true && oauth.clientId) {
    headers.Authorization = `Basic ${Buffer.from(`${oauth.clientId}:${oauth.clientSecret || ''}`).toString('base64')}`;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(5000, Number(oauth.timeoutMs) || 15000));
  try {
    const response = await fetch(oauth.tokenUrl, {
      method: 'POST',
      headers,
      body: form.toString(),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`OAuth HTTP ${response.status}: ${text.slice(0, 300)}`);
    const data = JSON.parse(text);
    const token = data.access_token || data.token;
    if (!token) throw new Error('OAuth tidak mengembalikan access_token.');
    const expiresIn = Math.max(60, Number(data.expires_in) || 3600);
    cache.set(key, { token, expiresAt: Date.now() + expiresIn * 1000 });
    return String(token);
  } finally {
    clearTimeout(timer);
  }
}

async function headers(config = {}) {
  const token = staticToken(config) || await fetchToken(config);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

module.exports = { headers, fetchToken, staticToken, cache };
