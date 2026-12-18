const TOKEN_KEY = 'exelyn.web.token';

export function token() {
  try {
    return localStorage.getItem(TOKEN_KEY) || new URLSearchParams(location.search).get('token') || '';
  } catch {
    return '';
  }
}

function headers(extra = {}) {
  const value = token();
  return value ? { ...extra, 'x-web-token': value } : extra;
}

export async function request(path, options = {}) {
  const res = await fetch(path, {
    cache: 'no-store',
    ...options,
    headers: headers(options.body ? { 'Content-Type': 'application/json', ...(options.headers || {}) } : options.headers),
  });
  const raw = await res.text();
  let body;
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = { text: raw }; }
  if (!res.ok) throw new Error(body.error || body.text || `HTTP ${res.status}`);
  return body;
}

export async function stream(path, body, onEvent, signal) {
  const res = await fetch(path, {
    method: 'POST',
    cache: 'no-store',
    signal,
    headers: headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`);
  if (!res.body) throw new Error('Streaming is not supported by this browser.');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let split;
    while ((split = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      let event = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      let parsed = data;
      try { parsed = JSON.parse(data); } catch {}
      onEvent(event, parsed);
    }
  }
}

export const getConfig = () => request('/api/config');
export const getSettings = () => request('/api/settings');
export const putSettings = (value) => request('/api/settings', { method: 'POST', body: JSON.stringify(value) });
export const getModels = () => request('/api/models');
export const getSessions = () => request('/api/sessions');
export const getSession = (id) => request(`/api/session?id=${encodeURIComponent(id || '')}`);
export const newSession = (title = 'New session') => request('/api/sessions', { method: 'POST', body: JSON.stringify({ title }) });
export const removeSession = (id) => request(`/api/sessions?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
export const getFiles = (path = '.') => request(`/api/files?path=${encodeURIComponent(path)}`);
export const getFile = (path) => request(`/api/file?path=${encodeURIComponent(path)}`);
export const putFile = (path, content) => request('/api/file', { method: 'POST', body: JSON.stringify({ path, content }) });
export const removeFile = (path) => request(`/api/file?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
export const moveFile = (path, nextPath) => request('/api/file', { method: 'PATCH', body: JSON.stringify({ path, nextPath }) });
export const getTools = () => request('/api/tools');
export const getCommands = () => request('/api/commands');
export const runCommand = (name, args = '', confirm = false) => request('/api/command', { method: 'POST', body: JSON.stringify({ name, args, confirm }) });
export const getProviders = () => request('/api/providers');
export const getProviderModels = (id) => request(`/api/providers/models?id=${encodeURIComponent(id)}`);
export const connectProvider = (id, apiKey) => request('/api/providers/connect', { method: 'POST', body: JSON.stringify({ id, apiKey }) });
export const activateProvider = (id, model) => request('/api/providers/activate', { method: 'POST', body: JSON.stringify({ id, model }) });
export const disconnectProvider = (id) => request('/api/providers/disconnect', { method: 'POST', body: JSON.stringify({ id }) });
export const getStatus = () => request('/api/status');
export const getGraph = () => request('/api/ex-graph/status');
export const buildModel = (script, name) => request('/api/model', { method: 'POST', body: JSON.stringify({ script, name }) });
export const exportWorkspace = (scope, name = '') => request('/api/export', { method: 'POST', body: JSON.stringify({ scope, name }) });
export const sendMessage = (body, onEvent, signal) => stream('/api/message', body, onEvent, signal);

export const modelUrl = (path) => `/models/${encodeURIComponent(path)}`;

export function nameOf(path = '') {
  return String(path).split('/').filter(Boolean).pop() || path;
}

export function extOf(path = '') {
  const name = nameOf(path);
  const at = name.lastIndexOf('.');
  return at > 0 ? name.slice(at + 1).toLowerCase() : '';
}

export function sizeOf(value = 0) {
  if (!value) return '0 B';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}
