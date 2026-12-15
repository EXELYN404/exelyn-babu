'use strict';

const crypto = require('crypto');
const contextIntegrity = require('./context_integrity');

const CACHE = new Map();

function num(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function settings(ctx = {}) {
  return {
    enabled: ctx.condenser !== false && process.env.EXELYN_CONDENSER !== '0',
    maxChars: num('EXELYN_NATIVE_CONTEXT_CHARS', 60000),
    ratio: Math.min(0.95, Math.max(0.4, Number(process.env.EXELYN_CONDENSE_RATIO) || 0.72)),
    minChars: num('EXELYN_CONDENSE_MIN_CHARS', 18000),
    maxMessages: num('EXELYN_CONDENSE_MAX_MESSAGES', 80),
    tail: num('EXELYN_CONDENSE_TAIL', 10),
    llm: process.env.EXELYN_CONDENSER_LLM !== '0',
    llmMinChars: num('EXELYN_CONDENSER_LLM_MIN_CHARS', 30000),
    timeoutMs: num('EXELYN_CONDENSER_TIMEOUT_MS', 8000),
    maxSummaryChars: num('EXELYN_CONDENSER_SUMMARY_CHARS', 7000),
  };
}

function messageText(message) {
  if (!message || typeof message !== 'object') return '';
  const content = typeof message.content === 'string'
    ? message.content
    : Array.isArray(message.content)
      ? message.content.map((item) => (typeof item === 'string' ? item : item?.text || '')).join(' ')
      : '';
  const calls = Array.isArray(message.tool_calls)
    ? message.tool_calls.map((call) => `${call.function?.name || 'tool'}(${String(call.function?.arguments || '').slice(0, 180)})`).join(', ')
    : '';
  return [calls, content].filter(Boolean).join(' | ');
}

function messageChars(message) {
  return messageText(message).length;
}

function totalChars(messages) {
  return (messages || []).reduce((sum, message) => sum + messageChars(message), 0);
}

function pruneToolOutputs(messages) {
  const keep = Math.max(1, Number(process.env.EXELYN_PRUNE_KEEP_TOOLS) || 3);
  const maxChars = Math.max(200, Number(process.env.EXELYN_PRUNE_TOOL_CHARS) || 700);
  let seen = 0;
  let changed = false;
  let saved = 0;
  const next = messages.map((message) => message);
  for (let index = next.length - 1; index >= 0; index -= 1) {
    const message = next[index];
    if (message?.role !== 'tool') continue;
    seen += 1;
    if (seen <= keep) continue;
    const content = String(message.content || '');
    if (content.length <= maxChars) continue;
    next[index] = {
      ...message,
      content: `${content.slice(0, maxChars)}\n… output old dipangkas (${content.length - maxChars} karakter). Read repeat file if detail this still needed.`,
      pruned: true,
    };
    saved += content.length - maxChars;
    changed = true;
  }
  return { changed, messages: next, saved };
}

function prunableChars(messages) {
  const keep = Math.max(1, Number(process.env.EXELYN_PRUNE_KEEP_TOOLS) || 3);
  const maxChars = Math.max(200, Number(process.env.EXELYN_PRUNE_TOOL_CHARS) || 700);
  let seen = 0;
  let total = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role !== 'tool') continue;
    seen += 1;
    if (seen <= keep) continue;
    total += Math.max(0, String(messages[index].content || '').length - maxChars);
  }
  return total;
}

function shouldCondense(messages, ctx = {}) {
  const cfg = settings(ctx);
  if (!cfg.enabled || !Array.isArray(messages) || messages.length < 6) return false;
  const chars = totalChars(messages);
  return chars >= Math.max(cfg.minChars, cfg.maxChars * cfg.ratio) || messages.length > cfg.maxMessages || prunableChars(messages) > 3000;
}

function deterministicSummary(dropped, maxChars) {
  const lines = [];
  for (const message of dropped) {
    const role = String(message?.role || 'message');
    const text = messageText(message).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    lines.push(`- ${role}: ${text.slice(0, 360)}`);
    if (lines.join('\n').length >= maxChars) break;
  }
  const body = lines.join('\n') || '(no content to condense)';
  return [
    '[CONTEXT CONDENSATION — REFERENCE ONLY]',
    'Older messages below have already been condensed. Do not repeat completed work.',
    'Use this summary as background; the latest tool result remains the primary evidence.',
    '',
    body,
    '',
    '[END CONDENSATION]',
  ].join('\n').slice(0, maxChars);
}

function digestForSummary(dropped, maxChars = 22000) {
  return dropped.map((message) => {
    const role = String(message?.role || 'message');
    return `## ${role}\n${messageText(message).slice(0, 1800)}`;
  }).join('\n\n').slice(0, maxChars);
}

async function llmSummary(dropped, ctx, cfg) {
  if (!cfg.llm || ctx.fast) return '';
  const chars = dropped.reduce((sum, message) => sum + messageChars(message), 0);
  if (chars < cfg.llmMinChars) return '';
  const taskFrame = ctx.taskFrame ? require('./task_frame').render(ctx.taskFrame) : '';
  const thinking = ctx.thinkingBlock ? `PLAN AND EVIDENCE (do not change):\n${String(ctx.thinkingBlock).slice(0, 5000)}\n\n` : '';
  const prompt = `Summarize the following agent conversation so the session can continue without re-reading every old message.\n\n${taskFrame ? `TASK FRAME (do not change):\n${taskFrame}\n\n` : ''}${thinking}Keep:
- active user goals and requests
- user decisions, constraints, and preferences
- created/modified files and important paths
- commands already run, verification results, and unresolved errors
- completed work (so it is not repeated) and next steps

Drop: process narration, praise, repetition, and details that are no longer relevant.
Do not invent results. Do not copy secrets. Write a compact summary in the same language as the conversation.

OLD CONVERSATION:
${digestForSummary(dropped)}`;
  let timer;
  try {
    const provider = require('../provider/router');
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('condenser timeout')), cfg.timeoutMs);
      timer.unref?.();
    });
    const raw = await Promise.race([
      provider.call(prompt, {
        systemPrompt: 'You are a factual and concise context condenser. Reply with summary text only.',
        role: 'condenser',
        model: process.env.EXELYN_CONDENSER_MODEL || undefined,
        maxTokens: 900,
        temperature: 0,
      }),
      timeout,
    ]);
    return String(raw || '').trim().slice(0, cfg.maxSummaryChars);
  } catch {
    return '';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function splitForCondensation(messages, cfg) {
  const system = messages[0]?.role === 'system' ? messages[0] : null;
  const start = system ? 1 : 0;
  const firstUser = messages.slice(start).find((message) => message?.role === 'user') || null;
  const tailSize = Math.max(2, Number(cfg.tail) || 10);
  let tailStart = Math.max(start, messages.length - tailSize);
  while (tailStart < messages.length - 1 && messages[tailStart]?.role === 'tool') tailStart += 1;
  if (tailStart <= start) tailStart = Math.max(start, messages.length - 1);
  const tail = messages.slice(tailStart);
  const dropped = messages.slice(start, tailStart);
  const prefix = firstUser && !tail.includes(firstUser) ? [firstUser] : [];
  return { system, firstUser, prefix, dropped, tail };
}

async function condense(messages, ctx = {}) {
  const cfg = settings(ctx);
  if (!cfg.enabled || !Array.isArray(messages) || messages.length < 6) {
    return { ok: true, changed: false, messages };
  }
  const force = ctx.force === true || ctx.boundary === true;
  const chars = totalChars(messages);
  const pruned = pruneToolOutputs(messages);
  if (pruned.changed) {
    if (ctx.state) ctx.state.prunedToolChars = (ctx.state.prunedToolChars || 0) + pruned.saved;
    if (ctx.onEvent) ctx.onEvent({ type: 'tool_prune', saved: pruned.saved });
  }
  const active = pruned.messages;
  if (!force && totalChars(active) < Math.max(cfg.minChars, cfg.maxChars * cfg.ratio) && active.length <= cfg.maxMessages) {
    return { ok: true, changed: pruned.changed, messages: active, pruned: pruned.saved };
  }
  const parts = splitForCondensation(active, cfg);
  if (!parts.dropped.length) return { ok: true, changed: pruned.changed, messages: active, pruned: pruned.saved };

  const fingerprint = crypto.createHash('sha256').update(parts.dropped.map(messageText).join('\n')).digest('hex');
  const cached = CACHE.get(fingerprint);
  let summary = cached && Date.now() - cached.at < 300000 ? cached.summary : '';
  let source = 'deterministic';
  if (!summary) {
    summary = await llmSummary(parts.dropped, { ...ctx, thinkingBlock: ctx.thinkingBlock || '' }, cfg);
    if (summary) source = 'llm';
    else summary = deterministicSummary(parts.dropped, cfg.maxSummaryChars);
    CACHE.set(fingerprint, { at: Date.now(), summary, source });
    if (CACHE.size > 40) CACHE.delete(CACHE.keys().next().value);
  } else {
    source = cached.source || source;
  }
  const beforeCondense = totalChars(active);
  const taskFrame = ctx.taskFrame ? require('./task_frame').render(ctx.taskFrame) : '';
  const thinking = ctx.thinkingBlock ? String(ctx.thinkingBlock).slice(0, 5000) : '';
  const summaryMessage = {
    role: 'system',
    content: `${summary}${taskFrame ? `\n\n${taskFrame}` : ''}${thinking ? `\n\n${thinking}` : ''}\n\n[CONDENSATION${ctx.boundary ? ' TASK BOUNDARY' : ''} ${parts.dropped.length} old messages; ${chars} chars -> ${summary.length} chars]`,
    condensed: true,
  };
  const next = contextIntegrity.sanitizeToolPairs([parts.system, summaryMessage, ...parts.prefix, ...parts.tail].filter(Boolean));
  if (ctx.state) {
    ctx.state.condensations = Array.isArray(ctx.state.condensations) ? ctx.state.condensations : [];
    ctx.state.condensations.push({
      at: new Date().toISOString(),
      dropped: parts.dropped.length,
      beforeChars: beforeCondense,
      afterChars: totalChars(next),
      summaryChars: summary.length,
      source,
      boundary: Boolean(ctx.boundary),
    });
  }
  if (ctx.onEvent) {
    ctx.onEvent({
      type: 'condensation',
      dropped: parts.dropped.length,
      beforeChars: beforeCondense,
      afterChars: totalChars(next),
      source,
      boundary: Boolean(ctx.boundary),
    });
  }
  return { ok: true, changed: true, messages: next, dropped: parts.dropped.length, source, boundary: Boolean(ctx.boundary), beforeChars: chars, afterChars: totalChars(next) };
}

async function compactAtBoundary(messages, ctx = {}) {
  if (!Array.isArray(messages) || messages.length < 10) return { ok: true, changed: false, messages };
  return condense(messages, { ...ctx, force: true, boundary: true });
}

function clearCache() {
  CACHE.clear();
}

module.exports = { settings, shouldCondense, condense, compactAtBoundary, pruneToolOutputs, prunableChars, deterministicSummary, splitForCondensation, totalChars, messageText, clearCache };
