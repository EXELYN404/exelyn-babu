'use strict';

const DEFAULT_BASE = 'https://integrate.api.nvidia.com/v1';

function cleanBase(value) {
  let raw = String(value || '').trim();
  if (!raw) return '';
  raw = raw.replace(/\/+$/, '');
  raw = raw.replace(/\/chat\/completions$/i, '');
  raw = raw.replace(/\/models$/i, '');
  if (!/\/v\d+$/i.test(raw)) raw += '/v1';
  return raw;
}

function baseUrl() {
  return cleanBase(
    process.env.NIM_BASE_URL ||
    process.env.NVIDIA_NIM_BASE_URL ||
    process.env.NVIDIA_BASE_URL ||
    DEFAULT_BASE
  );
}

function apiKey() {
  return String(process.env.NIM_API_KEY || process.env.NVIDIA_API_KEY || '').trim();
}

function isLocal() {
  try {
    const host = new URL(baseUrl()).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0';
  } catch {
    return false;
  }
}

function endpoint(suffix = '') {
  const base = new URL(baseUrl());
  const path = `${base.pathname.replace(/\/$/, '')}${suffix.startsWith('/') ? suffix : `/${suffix}`}`;
  return {
    url: `${base.origin}${path}`,
    protocol: base.protocol,
    hostname: base.hostname,
    port: base.port ? Number(base.port) : undefined,
    path,
    baseUrl: baseUrl(),
  };
}

function models() { return endpoint('/models'); }
function chat() { return endpoint('/chat/completions'); }

function headers(key = apiKey()) {
  const result = { 'Content-Type': 'application/json' };
  if (key) result.Authorization = `Bearer ${key}`;
  return result;
}

function missingKeyMessage() {
  return 'NVIDIA_API_KEY atau NIM_API_KEY belum di-set. Untuk NIM lokal tanpa auth, set NIM_BASE_URL ke http://localhost:8000/v1.';
}

module.exports = { DEFAULT_BASE, cleanBase, baseUrl, apiKey, isLocal, endpoint, models, chat, headers, missingKeyMessage };
