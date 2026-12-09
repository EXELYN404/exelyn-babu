'use strict';

const crypto = require('crypto');

const MAX_ENTRIES = Math.max(50, Number(process.env.EXELYN_CACHE_ENTRIES) || 400);
const TOOL_TTL = Math.max(1000, Number(process.env.EXELYN_TOOL_CACHE_TTL_MS) || 30000);
const PROMPT_TTL = Math.max(1000, Number(process.env.EXELYN_PROMPT_CACHE_TTL_MS) || 120000);

const toolStore = new Map();
const promptStore = new Map();
const stats = {
  toolHits: 0,
  toolMisses: 0,
  promptHits: 0,
  promptMisses: 0,
  warmed: 0,
  invalidations: 0,
};

function stable(value) {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}

function digest(value) {
  return crypto.createHash('sha1').update(String(value)).digest('hex');
}

function contextKey(ctx = {}) {
  const projectId = typeof ctx.project === 'string' ? ctx.project : ctx.project?.id;
  return `${projectId || 'default'}:${ctx.workspace || process.env.EXELYN_WORKSPACE || process.cwd()}`;
}

function toolKey(name, args, ctx = {}) {
  return `${contextKey(ctx)}:${name}:${digest(stable(args || {}))}`;
}

function getTool(name, args, ctx = {}) {
  const key = toolKey(name, args, ctx);
  const entry = toolStore.get(key);
  if (!entry) {
    stats.toolMisses += 1;
    return null;
  }
  if (entry.expires < Date.now()) {
    toolStore.delete(key);
    stats.toolMisses += 1;
    return null;
  }
  toolStore.delete(key);
  toolStore.set(key, entry);
  stats.toolHits += 1;
  return entry.value;
}

function setTool(name, args, ctx, value) {
  const key = toolKey(name, args, ctx);
  toolStore.set(key, { value, expires: Date.now() + TOOL_TTL });
  while (toolStore.size > MAX_ENTRIES) toolStore.delete(toolStore.keys().next().value);
}

function invalidateTools() {
  toolStore.clear();
  stats.invalidations += 1;
}

function memo(key, ttl, fn) {
  const entry = promptStore.get(key);
  if (entry && entry.expires >= Date.now()) {
    promptStore.delete(key);
    promptStore.set(key, entry);
    stats.promptHits += 1;
    return entry.value;
  }
  if (entry) promptStore.delete(key);
  stats.promptMisses += 1;
  const value = fn();
  promptStore.set(key, { value, expires: Date.now() + ttl });
  while (promptStore.size > MAX_ENTRIES) promptStore.delete(promptStore.keys().next().value);
  return value;
}

function warm(parts = {}) {
  const context = contextKey(parts.ctx || {});
  let count = 0;
  if (parts.systemPrompt) {
    memo(`warm:system:${context}:${digest(parts.systemPrompt)}`, PROMPT_TTL, () => parts.systemPrompt);
    count += 1;
  }
  if (parts.toolsDescription) {
    memo(`warm:tools:${context}:${digest(parts.toolsDescription)}`, PROMPT_TTL, () => parts.toolsDescription);
    count += 1;
  }
  if (parts.contextFiles) {
    memo(`warm:context:${context}:${digest(parts.contextFiles)}`, PROMPT_TTL, () => parts.contextFiles);
    count += 1;
  }
  stats.warmed += count;
  return count;
}

function snapshot() {
  return {
    ...stats,
    toolEntries: toolStore.size,
    promptEntries: promptStore.size,
    toolTtlMs: TOOL_TTL,
    promptTtlMs: PROMPT_TTL,
    maxEntries: MAX_ENTRIES,
  };
}

function clear() {
  toolStore.clear();
  promptStore.clear();
  stats.invalidations += 1;
  return snapshot();
}

module.exports = {
  stable,
  digest,
  contextKey,
  toolKey,
  getTool,
  setTool,
  invalidateTools,
  memo,
  warm,
  stats: snapshot,
  clear,
  TOOL_TTL,
  PROMPT_TTL,
};
