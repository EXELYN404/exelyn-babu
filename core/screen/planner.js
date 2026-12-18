'use strict';

const grammar = require('./grammar');
const actions = require('./actions');

const PLANNER_SYSTEM = [
  'You are the EXELYN screen planner. You turn one user goal into atomic UI actions.',
  'Reply with one action per line. No prose, no markdown fences, no numbering.',
  'Allowed lines:',
  '{"action":"click","x":120,"y":340}',
  '{"action":"double_click","x":120,"y":340}',
  '{"action":"right_click","x":120,"y":340}',
  '{"action":"drag","fromX":10,"fromY":20,"toX":300,"toY":400}',
  '{"action":"scroll","direction":"down","amount":4}',
  '{"action":"press","keys":["ctrl","l"]}',
  '{"action":"type","text":"hello"}',
  '{"action":"press","keys":["enter"],"intent":"send"}',
  '{"action":"click","x":120,"y":340,"intent":"delete"}',
  '{"action":"open","target":"https://example.com"}',
  '{"action":"focus","target":"Window title"}',
  '{"action":"wait","ms":400}',
  'done',
  'Coordinates are pixels in the attached screen frame. Never target password fields, never type credentials, never confirm payments or deletion.',
  'Use actual values from the goal. Never emit placeholders such as "target URL", "text", "keys like ctrl+l", or "<url>".',
  'If no screen frame is attached, prefer open, type, and press actions that do not need coordinates.',
  'If an action sends a message or email, deletes data, pays, fills credentials, or shares data, add "intent":"send"|"delete"|"financial"|"credentials"|"share".',
  'If the goal needs confirmation, still plan the steps; the runtime will gate them.',
].join('\n');

const FAST_SYSTEM = [
  'You are the EXELYN fast decision model.',
  'Answer with one JSON object only: {"done":true|false,"changed":true|false,"risk":"safe"|"confirm"|"blocked","reason":"short"}',
  'done: the goal is already satisfied by the visible screen.',
  'changed: the screen changed since the previous frame.',
  'risk: risk level of the next planned action.',
].join('\n');

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const fenced = raw.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(fenced); } catch {}
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(fenced.slice(start, end + 1)); } catch {}
  }
  return null;
}

function parseLine(line) {
  const text = String(line || '').trim().replace(/^[-*]\s*/, '').replace(/^\d+[.)]\s*/, '');
  if (!text) return { skip: true };
  if (/^(?:done|selesai|finish)$/i.test(text)) return { done: true };
  const json = extractJson(text);
  if (json && typeof json === 'object') {
    const kind = json.action || json.kind || json.type;
    if (!kind) return { skip: true };
    if (/^(done|finish)$/i.test(String(kind))) return { done: true };
    const action = actions.normalize({ ...json, kind });
    return { action };
  }
  const parsed = grammar.parse(text);
  if (parsed.matched) return { action: actions.normalize(parsed.action) };
  return { skip: true };
}

const PLACEHOLDER = /^(?:target url|url|text|keys?|key|keys like .*|window title|app|hello|example|example\.com|\.\.\.|<.*>)$/i;

function usable(action) {
  if (!action) return false;
  if (action.kind === 'open' && (!action.target || PLACEHOLDER.test(String(action.target).trim()))) return false;
  if (action.kind === 'type' && (!action.text || PLACEHOLDER.test(String(action.text).trim()))) return false;
  if (action.kind === 'focus' && (!action.target || PLACEHOLDER.test(String(action.target).trim()))) return false;
  if (action.kind === 'press' && (!Array.isArray(action.keys) || !action.keys.length || action.keys.some((key) => /^(?:keys?|like)$/i.test(key)))) return false;
  return true;
}

function frameContext(context = {}) {
  const parts = [];
  if (context.app) parts.push(`app: ${context.app}`);
  if (context.title) parts.push(`window: ${context.title}`);
  if (context.url) parts.push(`url: ${context.url}`);
  if (context.width && context.height) parts.push(`frame: ${context.width}x${context.height}`);
  if (context.mode) parts.push(`mode: ${context.mode}`);
  if (context.lastResult) parts.push(`last result: ${context.lastResult}`);
  return parts.join(' | ');
}

function createPlanner(options = {}) {
  const router = options.router || require('../../provider/router');
  const plannerRole = options.plannerRole || 'planner';
  const fastRole = options.fastRole || 'decider';

  async function planStream({ instruction, context = {}, onAction, onDelta, signal }) {
    const user = [
      `Goal: ${String(instruction || '').trim()}`,
      frameContext(context) ? `Context: ${frameContext(context)}` : '',
      'Return the atomic action lines now.',
    ].filter(Boolean).join('\n');
    const messages = [
      { role: 'system', content: PLANNER_SYSTEM },
      { role: 'user', content: user },
    ];
    async function attempt(inputMessages, maxTokens) {
      let buffer = '';
      let emitted = 0;
      let done = false;
      const handleLine = (line) => {
        const parsed = parseLine(line);
        if (parsed.done) { done = true; return; }
        if (!parsed.action || !usable(parsed.action)) return;
        emitted += 1;
        if (typeof onAction === 'function') onAction(parsed.action, emitted);
      };
      const consume = (text) => {
        buffer += text;
        let cut = buffer.indexOf('\n');
        while (cut >= 0) {
          const line = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 1);
          if (signal?.aborted) return;
          handleLine(line);
          cut = buffer.indexOf('\n');
        }
      };

      if (typeof router.chatStream === 'function') {
        await router.chatStream(inputMessages, {
          role: plannerRole,
          maxTokens,
          temperature: 0.1,
          signal,
        }, (delta) => {
          if (typeof onDelta === 'function') onDelta(delta);
          consume(delta);
        });
      } else {
        const result = await router.chat(inputMessages, { role: plannerRole, maxTokens, temperature: 0.1, signal });
        consume(result?.content || '');
      }
      if (buffer.trim()) handleLine(buffer);
      return { emitted, done };
    }

    const budget = options.maxTokens || 700;
    let outcome = await attempt(messages, budget);
    if (!outcome.emitted && !outcome.done && !signal?.aborted) {
      const retry = [
        ...messages,
        { role: 'user', content: 'Output only the atomic action lines now. Do not explain your reasoning.' },
      ];
      outcome = await attempt(retry, Math.max(budget, 1200));
    }
    if (!outcome.emitted && !outcome.done) {
      const error = new Error('Model tidak menghasilkan aksi yang bisa dijalankan.');
      error.code = 'EMPTY_PLAN';
      throw error;
    }
    return { ok: true, actions: outcome.emitted, done: outcome.done };
  }

  async function decide({ question, context = {}, action = null, kind = 'done' }) {
    const payload = {
      question: String(question || '').slice(0, 500),
      kind,
      action,
      context: {
        app: context.app || null,
        title: context.title || null,
        url: context.url || null,
        mode: context.mode || null,
        frameChanged: Boolean(context.frameChanged),
        lastResult: context.lastResult || null,
      },
    };
    const result = await router.chat([
      { role: 'system', content: FAST_SYSTEM },
      { role: 'user', content: JSON.stringify(payload) },
    ], { role: fastRole, maxTokens: options.fastMaxTokens || 160, temperature: 0 });
    const parsed = extractJson(result?.content || '') || {};
    return {
      done: Boolean(parsed.done),
      changed: Boolean(parsed.changed),
      risk: ['safe', 'confirm', 'blocked'].includes(String(parsed.risk)) ? parsed.risk : 'safe',
      reason: String(parsed.reason || '').slice(0, 200),
      model: result?.model || '',
    };
  }

  return { planStream, decide, parseLine, available: () => router.hasAnyProvider(), PLANNER_SYSTEM, FAST_SYSTEM };
}

module.exports = { createPlanner, parseLine, extractJson, usable, PLANNER_SYSTEM, FAST_SYSTEM };
