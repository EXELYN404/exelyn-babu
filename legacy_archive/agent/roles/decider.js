'use strict';

const provider = require('../../provider/router');
const { buildSystemPrompt } = require('../system_prompt');

const FALLBACK = (intent) => ({
  intent,
  should_browse: false,
  confidence: 0.5,
  reason: 'fallback to classifier (decider error)',
});

function parseJSON(raw) {
  try {
    return JSON.parse(raw);
  } catch {}
  const match = raw.match(/\{[\s\S]*?\}/);
  if (match) {
    try {
      return JSON.parse(match[0]);
    } catch {}
  }
  try {
    const cleaned = raw
      .replace(/,\s*}/g, '}')
      .replace(/,\s*]/g, ']')
      .replace(/'/g, '"');
    const m = cleaned.match(/\{[\s\S]*?\}/);
    if (m) return JSON.parse(m[0]);
  } catch {}
  return null;
}

async function decide(input, history = '', classifierIntent = 'chat') {
  const prompt = `You are the intent classifier for the Exelyn Babu AI agent (Exelyn Agent).
Reply with JSON only, with no other text.

INPUT: "${input}"
HISTORY: ${history || '(empty)'}
CLASSIFIER: ${classifierIntent}

INTENT:
- chat: conversation, opinion, greeting, light follow-up, short reaction
- research: needs internet data (news, facts, lyrics, prices, policy)
- build: create code/script/app/bot/tool
- fix: debug or fix a code error
- automation: automated or scheduled system

BROWSE = true ONLY when real-time or external data is required.
BROWSE = false for opinion, chat, follow-up, and general questions.

IMPORTANT RULES:
- Questions about a SYSTEM/AI error (not the user's code) -> chat
- Fix ONLY when the user pastes code/a stack trace or asks to debug specific code
- "why is there an error?" without code/stack trace -> chat
- short sentences under 5 words without technical context -> chat
- short follow-ups ("is it heavy?", "the one from before?", "then?") -> chat, no browse
- when unsure between chat and another intent -> choose chat

{"intent":"...","should_browse":false,"confidence":0.0,"reason":"..."}`;

  try {
    const raw = await provider.call(prompt, {
      maxTokens: 100,
      temperature: 0.1,
      systemPrompt: buildSystemPrompt({ role: 'decider' }),
    });
    const parsed = parseJSON(raw);
    if (!parsed) return FALLBACK(classifierIntent);
    const validIntents = ['chat', 'research', 'build', 'fix', 'automation'];
    if (!validIntents.includes(parsed.intent))
      return FALLBACK(classifierIntent);
    parsed.should_browse = parsed.should_browse === true;
    parsed.confidence =
      typeof parsed.confidence === 'number'
        ? Math.min(1, Math.max(0, parsed.confidence))
        : 0.7;
    return parsed;
  } catch {
    return FALLBACK(classifierIntent);
  }
}

module.exports = { decide };
