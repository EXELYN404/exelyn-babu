'use strict';

// Some providers return the hidden scratchpad in `reasoning_content` and the
// answer in `content`. Others (mostly free reasoning models) put the whole
// scratchpad in `content` when thinking cannot be disabled. Neither may reach
// the user as an answer: a reasoning field is never content, and content that
// is clearly a scratchpad is a failed attempt that the router can retry.

const THINKING_OPENING = /^\s*(?:here(?:'s| is)\s+(?:a|my)?\s*(?:thinking|thought|reasoning)\s*(?:process)?|thinking process|reasoning process|let me think|okay,? let(?:'s| us) (?:think|break)|i(?:'ll| will) (?:think|reason)|analyze (?:the )?(?:user'?s? )?request|step 1\s*[::.)-])/i;
const THINKING_MARKERS = /analyze (?:the )?(?:user'?s? )?request|drafting options|final decision|check constraints|identify key elements|let'?s (?:pick|go with|finalize|refine|output)|thinking process/gi;

function contentOf(message = {}) {
  const value = message?.content;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
  }
  return '';
}

function reasoningOf(message = {}) {
  const value = message?.reasoning_content ?? message?.reasoning ?? message?.reasoning_text ?? '';
  return typeof value === 'string' ? value : '';
}

function looksLikeThinking(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  if (THINKING_OPENING.test(value)) return true;
  const markers = new Set((value.match(THINKING_MARKERS) || []).map((item) => item.toLowerCase()));
  return markers.size >= 3 && value.length > 300;
}

function repeatedReasoning(text, options = {}) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length < (options.minChars || 400)) return false;
  const tail = value.slice(-(options.window || 1600));
  const sentences = tail.split(/(?<=[.!?])\s+/).filter((item) => item.length >= 20);
  if (sentences.length >= 4) {
    const last = sentences.at(-1);
    if (sentences.filter((item) => item === last).length >= 4) return true;
  }
  for (const size of [80, 120]) {
    const counts = new Map();
    for (let index = 0; index + size <= tail.length; index += 20) {
      const key = tail.slice(index, index + size);
      const count = (counts.get(key) || 0) + 1;
      if (count >= 4) return true;
      counts.set(key, count);
    }
  }
  return false;
}

function reasoningOnlyError(label, finish) {
  const error = new Error(`${label}: model only returned its thinking (finish_reason=${finish || 'unknown'})`);
  error.code = 'REASONING_ONLY';
  return error;
}

// Holds the first characters of a stream until it is clear they are an answer
// and not a scratchpad, so thinking never reaches the UI.
function createThinkingGuard(onDelta, hold = 200) {
  let mode = 'buffering';
  let pending = '';
  return {
    push(text) {
      if (mode === 'open') {
        if (typeof onDelta === 'function') onDelta(text);
        return;
      }
      if (mode === 'blocked') return;
      pending += text;
      if (looksLikeThinking(pending)) {
        mode = 'blocked';
        pending = '';
        return;
      }
      if (pending.length < hold) return;
      mode = 'open';
      const out = pending;
      pending = '';
      if (typeof onDelta === 'function') onDelta(out);
    },
    flush() {
      if (mode === 'buffering' && pending) {
        const out = pending;
        pending = '';
        if (typeof onDelta === 'function') onDelta(out);
      }
      return mode !== 'blocked';
    },
    get blocked() {
      return mode === 'blocked';
    },
  };
}

module.exports = { contentOf, reasoningOf, looksLikeThinking, repeatedReasoning, reasoningOnlyError, createThinkingGuard };
