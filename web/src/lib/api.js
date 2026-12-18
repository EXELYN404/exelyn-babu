const TOKEN_KEY = 'exelyn.web.token';

export function token() {
  try {
    return localStorage.getItem(TOKEN_KEY) || new URLSearchParams(location.search).get('token') || '';
  } catch {
    return '';
  }
}

function authHeaders(extra = {}) {
  const headers = { ...extra };
  const t = token();
  if (t) headers['x-web-token'] = t;
  return headers;
}

export async function api(path, options = {}) {
  const headers = authHeaders(options.body ? { 'Content-Type': 'application/json', ...(options.headers || {}) } : options.headers || {});
  const res = await fetch(path, { cache: 'no-store', ...options, headers });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { text }; }
  if (!res.ok) throw new Error(data.error || data.text || `HTTP ${res.status}`);
  return data;
}

export async function sse(path, body, onEvent, signal) {
  const res = await fetch(path, {
    method: 'POST',
    cache: 'no-store',
    signal,
    headers: authHeaders({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  if (!res.body) throw new Error('Streaming tidak didukung browser ini.');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      let event = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      let payload = data;
      try { payload = JSON.parse(data); } catch {}
      onEvent(event, payload);
    }
  }
}

export const config = () => api('/api/config');
export const telemetry = () => api('/api/telemetry');
export const settings = () => api('/api/settings');
export const saveSettings = (body) => api('/api/settings', { method: 'POST', body: JSON.stringify(body) });
export const models = () => api('/api/models');
export const sessions = () => api('/api/sessions');
export const session = (id) => api(`/api/session?id=${encodeURIComponent(id || '')}`);
export const files = (path = '.') => api(`/api/files?path=${encodeURIComponent(path)}`);
export const file = (path) => api(`/api/file?path=${encodeURIComponent(path)}`);
export const saveFile = (path, content) => api('/api/file', { method: 'POST', body: JSON.stringify({ path, content }) });
export const deleteFile = (path) => api(`/api/file?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
export const renameFile = (path, nextPath) => api('/api/file', { method: 'PATCH', body: JSON.stringify({ path, nextPath }) });
export const tools = () => api('/api/tools');
export const commands = () => api('/api/commands');
export const runCommand = (name, args = '', confirm = false) => api('/api/command', { method: 'POST', body: JSON.stringify({ name, args, confirm }) });
export const providers = () => api('/api/providers');
export const providerModels = (id) => api(`/api/providers/models?id=${encodeURIComponent(id)}`);
export const connectProvider = (id, apiKey) => api('/api/providers/connect', { method: 'POST', body: JSON.stringify({ id, apiKey }) });
export const activateProvider = (id, model) => api('/api/providers/activate', { method: 'POST', body: JSON.stringify({ id, model }) });
export const disconnectProvider = (id) => api('/api/providers/disconnect', { method: 'POST', body: JSON.stringify({ id }) });
export const systemStatus = () => api('/api/status');
export const createSession = (title = 'New session') => api('/api/sessions', { method: 'POST', body: JSON.stringify({ title }) });
export const deleteSession = (id) => api(`/api/sessions?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
export const graphStatus = () => api('/api/ex-graph/status');
export const runModel = (script, name) => api('/api/model', { method: 'POST', body: JSON.stringify({ script, name }) });
export const exportWorkspace = (scope, name = '') => api('/api/export', { method: 'POST', body: JSON.stringify({ scope, name }) });

export function fileUrl(path) {
  return `/models/${encodeURIComponent(path)}`;
}

export function basename(path = '') {
  return String(path).split('/').filter(Boolean).pop() || path;
}

export function ext(path = '') {
  const name = basename(path);
  const index = name.lastIndexOf('.');
  return index > 0 ? name.slice(index + 1).toLowerCase() : '';
}

export function formatBytes(bytes = 0) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
