'use strict';

function estimateTokens(text) {
  const value = String(text == null ? '' : text);
  if (!value) return 0;
  return Math.max(1, Math.ceil(value.length / 4));
}

function estimateMessages(messages) {
  if (!Array.isArray(messages)) return 0;
  return messages.reduce((total, message) => total + estimateTokens(message.content) + 8, 0);
}

function contextLimit() {
  const configured = Number(process.env.EXELYN_CONTEXT_TOKENS);
  return Number.isFinite(configured) && configured > 0 ? configured : 32000;
}

function contextInfo(messages) {
  const used = estimateMessages(messages);
  const limit = contextLimit();
  return {
    used,
    limit,
    percent: Math.min(100, Math.round((used / limit) * 100)),
    label: `${Math.round(used / 100) / 10}k/${Math.round(limit / 1000)}k`,
  };
}

function compactMessages(messages, keep = 12) {
  if (!Array.isArray(messages) || messages.length <= keep) return messages || [];
  const old = messages.slice(0, -keep);
  const recent = messages.slice(-keep);
  const summary = old
    .filter((message) => ['user', 'assistant'].includes(message.role))
    .map((message) => `${message.role}: ${String(message.content || '').replace(/\s+/g, ' ').slice(0, 180)}`)
    .join('\n');
  return [
    {
      id: `summary-${Date.now()}`,
      role: 'system',
      content: `Ringkasan percakapan sebelumnya:\n${summary || '(tidak ada)'}`,
      ts: Date.now(),
      summary: true,
    },
    ...recent,
  ];
}

module.exports = { estimateTokens, estimateMessages, contextLimit, contextInfo, compactMessages };
