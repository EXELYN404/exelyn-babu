'use strict';

// Context invariants adapted from OpenHands' context view properties. Native
// providers reject an assistant tool call without a matching tool result, and
// they reject a tool result without a preceding call. Trimming and condensation
// must never create either shape.

function contentText(message) {
  if (!message || typeof message !== 'object') return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content.map((item) => (typeof item === 'string' ? item : item?.text || '')).join(' ');
  }
  return '';
}

function cap(value, max) {
  const text = String(value == null ? '' : value);
  return text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} characters truncated)` : text;
}

function callId(call, index) {
  return String(call?.id || call?.tool_call_id || `call-${index}`);
}

function callName(call) {
  return String(call?.function?.name || call?.name || 'tool');
}

function resultId(message) {
  return String(message?.tool_call_id || message?.tool_call?.id || message?.call_id || '');
}

function resultName(message) {
  return String(message?.name || message?.tool_name || message?.tool_call?.function?.name || 'tool');
}

function placeholder(call, id) {
  return {
    role: 'tool',
    tool_call_id: id,
    name: callName(call),
    tool_name: callName(call),
    content: `Tool result for ${callName(call)} is unavailable in the current context. Call the tool again if the result is still needed.`,
    synthetic: true,
  };
}

function sanitizeToolPairs(messages) {
  const input = Array.isArray(messages) ? messages : [];
  const out = [];
  const seenResults = new Set();
  let pending = new Map();

  const flushPending = () => {
    for (const [id, call] of pending) out.push(placeholder(call, id));
    pending = new Map();
  };

  for (let index = 0; index < input.length; index += 1) {
    const message = input[index];
    if (!message || typeof message !== 'object') continue;
    const role = String(message.role || '');

    if (role === 'assistant') {
      if (pending.size) flushPending();
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      out.push(message);
      calls.forEach((call, callIndex) => {
        pending.set(callId(call, callIndex), call);
      });
      continue;
    }

    if (role === 'tool') {
      const id = resultId(message);
      if (!id || !pending.has(id) || seenResults.has(id)) continue;
      pending.delete(id);
      seenResults.add(id);
      out.push(message);
      continue;
    }

    if (pending.size) flushPending();
    out.push(message);
  }

  if (pending.size) flushPending();
  return out;
}

function validateToolPairs(messages) {
  const issues = [];
  const pending = new Map();
  const seen = new Set();
  const list = Array.isArray(messages) ? messages : [];
  const checkPending = (where) => {
    for (const [id, call] of pending) issues.push(`missing tool result for ${callName(call)} (${id}) before ${where}`);
    pending.clear();
  };
  for (let index = 0; index < list.length; index += 1) {
    const message = list[index] || {};
    const role = String(message.role || '');
    if (role === 'assistant') {
      checkPending(`assistant message at ${index}`);
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      calls.forEach((call, callIndex) => pending.set(callId(call, callIndex), call));
    } else if (role === 'tool') {
      const id = resultId(message);
      if (!id) issues.push(`tool result at ${index} has no tool_call_id`);
      else if (!pending.has(id)) issues.push(`orphan tool result ${id} at ${index}`);
      else if (seen.has(id)) issues.push(`duplicate tool result ${id} at ${index}`);
      else {
        pending.delete(id);
        seen.add(id);
      }
    } else {
      checkPending(`message at ${index}`);
    }
  }
  checkPending('end of context');
  return { ok: issues.length === 0, issues };
}

function messageDigest(message) {
  const role = String(message?.role || '');
  if (role === 'assistant') {
    const calls = Array.isArray(message.tool_calls)
      ? message.tool_calls.map((call) => `${callName(call)}(${cap(call.function?.arguments || '', 160)})`).join(', ')
      : '';
    return [calls, contentText(message).replace(/\s+/g, ' ').trim()].filter(Boolean).join(' | ');
  }
  return contentText(message).replace(/\s+/g, ' ').trim();
}

function droppedContextSummary(dropped, maxChars = 5000) {
  const lines = dropped.slice(-24)
    .filter((message) => message && ['user', 'assistant', 'tool'].includes(message.role))
    .map((message) => `${message.role}: ${cap(messageDigest(message), 260)}`)
    .filter((line) => line.split(':').slice(1).join(':').trim());
  if (!lines.length) return '';
  return cap([
    '[PREVIOUS CONTEXT SUMMARY — completed work does not need to be repeated]',
    ...lines,
  ].join('\n'), maxChars);
}

function compactMessages(messages) {
  return messages.map((message, index) => {
    if (!message || index === 0) return message;
    const limit = message.role === 'tool' ? 4000 : 5000;
    return { ...message, content: cap(contentText(message), limit) };
  });
}

function totalChars(messages) {
  return (messages || []).reduce((sum, message) => sum + contentText(message).length, 0);
}

function trimNativeMessages(messages, maxChars = 36000, options = {}) {
  const list = Array.isArray(messages) ? messages : [];
  if (!list.length) return [];
  const compact = sanitizeToolPairs(compactMessages(list));
  if (totalChars(compact) <= maxChars) return compact;

  const system = compact[0]?.role === 'system' ? compact[0] : null;
  const start = system ? 1 : 0;
  const firstUser = compact.slice(start).find((message) => message?.role === 'user') || null;
  const fixedChars = contentText(system).length + contentText(firstUser).length;
  const tailBudget = Math.max(800, maxChars - fixedChars - 800);

  // Take as much recent context as fits, then walk back to the assistant call
  // that owns the first retained tool result.
  let tailStart = compact.length;
  let used = 0;
  while (tailStart > start) {
    const message = compact[tailStart - 1];
    const size = contentText(message).length;
    if (used + size > tailBudget && tailStart < compact.length) break;
    tailStart -= 1;
    used += size;
  }
  while (tailStart > start && compact[tailStart]?.role === 'tool') tailStart -= 1;
  if (tailStart >= compact.length - 1) tailStart = Math.max(start, compact.length - 2);

  const build = (from) => {
    const tail = compact.slice(from);
    const prefix = firstUser && !tail.includes(firstUser) ? [firstUser] : [];
    const dropped = compact.slice(start, from);
    const remaining = maxChars - contentText(system).length - contentText(prefix[0]).length - totalChars(tail);
    const summaryBudget = Math.max(600, Math.min(Math.floor(maxChars * 0.22), remaining));
    const extra = String(options.extra || '').trim().slice(0, 2500);
    const summaryText = [droppedContextSummary(dropped, summaryBudget), extra].filter(Boolean).join('\n\n');
    const summary = summaryText ? { role: 'system', content: cap(summaryText, summaryBudget + extra.length) } : null;
    return sanitizeToolPairs([system, summary, ...prefix, ...tail].filter(Boolean));
  };

  let result = build(tailStart);
  while (totalChars(result) > maxChars && tailStart < compact.length - 2) {
    let next = tailStart + 1;
    while (next < compact.length && compact[next]?.role === 'tool') next += 1;
    if (next >= compact.length - 1) break;
    tailStart = next;
    result = build(tailStart);
  }
  return result;
}

function dedupeObservations(observations, options = {}) {
  const keep = options.keep === 'first' ? 'first' : 'last';
  const seen = new Map();
  for (const observation of Array.isArray(observations) ? observations : []) {
    if (!observation || !observation.tool) continue;
    const key = `${observation.tool}\n${JSON.stringify(observation.args || {})}\n${String(observation.result || '')}`;
    if (!seen.has(key) || keep === 'last') seen.set(key, observation);
  }
  return [...seen.values()];
}

module.exports = {
  contentText,
  sanitizeToolPairs,
  validateToolPairs,
  trimNativeMessages,
  dedupeObservations,
  messageDigest,
  droppedContextSummary,
};
