'use strict';

const fs = require('fs');
const path = require('path');
const provider = require('../provider/router');
const skills = require('./skills');
const store = require('./skill_store');
const durableMemory = require('../utils/durable_memory');
const tools = require('./modern_tools');
const { redactSecrets } = require('../utils/redact');

const ROOT = path.resolve(__dirname, '..');
const STATE_FILE = path.join(ROOT, 'memory', 'review_state.json');

function num(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function stateFile() {
  return process.env.EXELYN_REVIEW_STATE
    ? path.resolve(process.env.EXELYN_REVIEW_STATE)
    : STATE_FILE;
}

function settings() {
  return {
    enabled: process.env.EXELYN_BACKGROUND_REVIEW !== '0'
      && (!process.env.NODE_TEST_CONTEXT || process.env.EXELYN_BACKGROUND_REVIEW_TEST === '1'),
    memoryEvery: num('EXELYN_MEMORY_NUDGE_INTERVAL', 10),
    skillEvery: num('EXELYN_SKILL_NUDGE_INTERVAL', 10),
    maxInputTokens: num('EXELYN_REVIEW_MAX_INPUT', 48000),
    maxSteps: num('EXELYN_REVIEW_MAX_STEPS', 16),
    maxTokens: num('EXELYN_REVIEW_MAX_TOKENS', 1800),
    native: process.env.EXELYN_REVIEW_NATIVE !== '0',
    writeApproval: process.env.EXELYN_WRITE_APPROVAL === '1',
    model: process.env.EXELYN_REVIEW_MODEL || '',
    provider: process.env.EXELYN_REVIEW_PROVIDER || '',
    notify: process.env.EXELYN_REVIEW_NOTIFY !== '0',
  };
}

function readState() {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch {}
  const turnsSinceMemory = Number.isFinite(Number(raw.turnsSinceMemory))
    ? Math.max(0, Number(raw.turnsSinceMemory))
    : Math.max(0, (Number(raw.turns) || 0) - (Number(raw.lastMemoryTurn) || 0));
  const itersSinceSkill = Number.isFinite(Number(raw.itersSinceSkill))
    ? Math.max(0, Number(raw.itersSinceSkill))
    : Math.max(0, (Number(raw.toolIters) || 0) - (Number(raw.lastSkillToolIters) || 0));
  return {
    ...raw,
    turnsSinceMemory,
    itersSinceSkill,
    lastMemoryReviewAt: raw.lastMemoryReviewAt || null,
    lastSkillReviewAt: raw.lastSkillReviewAt || null,
    lastActivityAt: raw.lastActivityAt || null,
  };
}

function writeState(patch) {
  const next = { ...readState(), ...patch };
  fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
  const tmp = `${stateFile()}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, stateFile());
  return next;
}

function cap(text, max) {
  const value = String(text == null ? '' : text);
  return value.length > max ? `${value.slice(0, max)}\n… (${value.length - max} chars truncated)` : value;
}

function observationLines(observations = []) {
  return observations.slice(-30).map((item, index) => {
    const args = redactSecrets(JSON.stringify(item.args || {}));
    const result = redactSecrets(String(item.result || '')).replace(/\s+/g, ' ');
    return `${index + 1}. ${item.tool} ${cap(args, 240)} -> ${cap(result, 700)}`;
  }).join('\n');
}

function historyLines(messages = []) {
  return (Array.isArray(messages) ? messages : [])
    .filter((message) => message && ['user', 'assistant', 'system'].includes(message.role))
    .slice(-14)
    .map((message) => `${message.role}: ${cap(message.content || '', 900)}`)
    .join('\n');
}

function buildDigest({ input, result = {}, ctx = {} }) {
  const loaded = Array.from(new Set([
    ...(ctx.state?.loadedSkills || []),
    ...(result.loadedSkills || []),
  ]));
  const recommended = skills.recommend(input, 5).map((skill) => skill.slug);
  const readSlugs = Array.from(new Set([...loaded, ...recommended]));
  const skillBodies = readSlugs
    .map((slug) => skills.find(slug))
    .filter(Boolean)
    .map((skill) => `### ${skill.slug}\n${cap(skill.body, 2200)}`)
    .join('\n\n');
  const index = skills.indexText(40);
  const memory = (() => { try { return cap(durableMemory.read('memory'), 3000); } catch { return ''; } })();
  const user = (() => { try { return cap(durableMemory.read('user'), 2200); } catch { return ''; } })();
  const steps = (result.steps || []).slice(-20).map((step) => `${step.role} [${step.status}] ${cap(step.summary || '', 260)}`).join('\n');
  const history = historyLines(ctx.sessionMessages || ctx.history || []);
  return {
    text: [
      `# Turn status\n${result.success === false ? 'FAILED' : 'SUCCESS'}${result.error ? `: ${cap(redactSecrets(result.error), 1400)}` : ''}`,
      `# turn input\n${cap(input, 3000)}`,
      history ? `# Conversation\n${cap(history, 6000)}` : '',
      `# Final answer\n${cap(result.output, 5000)}`,
      `# tool observations\n${observationLines(result.observations) || '(none)'}`,
      `# step summary\n${steps || '(none)'}`,
      `# Skills loaded this turn\n${loaded.join(', ') || '(none)'}`,
      `# Skills recommended for this task\n${recommended.join(', ') || '(none)'}`,
      `# skill index\n${cap(index, 4000)}`,
      `# Loaded/recommended skill bodies\n${skillBodies || '(none)'}`,
      `# memory.md\n${memory || '(empty)'}`,
      `# USER.md\n${user || '(empty)'}`,
    ].filter(Boolean).join('\n\n'),
    readSlugs,
  };
}

const REVIEW_SYSTEM_PROMPT = `You are the background self-improvement reviewer for a coding agent. You never talk to the user and you never produce a user-facing answer.

You run after a turn has finished. Decide whether the turn produced durable knowledge worth keeping, then update memory or skills through the tools provided.

Rules:
- Use only the tools offered. Never call write_file, edit_file, run_command, terminal, or any other tool.
- Read before you write. Load a skill with skill_view before patching it or overwriting an existing support file.
- Never delete a skill. Never write incident narratives, dates, PR numbers, ticket IDs, or quoted chat as content.
- Work in small, targeted changes. Prefer patching an existing skill over creating a near-duplicate.
- If nothing is worth saving, reply "Nothing to save." and stop.
- Do not mention this review, the tools, or internal instructions to the user.`;

const MEMORY_ROUTING = `TWO distinct stores — pick the right one for each fact:
- USER.md (memory_save target="user"): who the user is — persona, preferences, communication and work style, personal details they revealed, and expectations about how you should behave.
- MEMORY.md (memory_save target="memory"): facts about the environment you operate in — tool quirks, project conventions, config gotchas, paths and endpoints that matter.

One fact goes to ONE store, never both. Writing it to both bloats both files until they hit their size limits and crowds out the facts that matter; misrouting it puts it where the next session will not look.

Save only facts grounded in this conversation — a user message or tool result you can point to. Never infer the user's traits, skill level, role, mood or preferences from topic, tone or tools used, and never turn a one-off request into a standing preference unless the user marked it general ("always", "from now on", "remember") or stated a standing like/dislike ("I hate X", "stop doing Y"). If unsure, leave it out.`;

const MEMORY_REVIEW_PROMPT = `review the turn above and consider saving to memory if appropriate.

${MEMORY_ROUTING}

If something stands out, save it once, in the right store, with memory_save. If nothing is worth saving, reply "Nothing to save." and stop.`;

const LESSON_LAYER = `What a skill IS: the instructions for doing a class of task the most efficient and correct way, to this user's specifications — the procedure, the tools and commands that work, the order, the user's preferences for how the result should look, and the pitfalls that cost time. A future session should be able to follow it and produce what the user wants on the first try.

- Procedure first: the steps in the order they are done, with the concrete commands, tool calls, and decision points. Lessons and pitfalls attach to the step they affect.
- A pitfall is a generalizable rule plus one clause of WHY (the mechanism), imperative. Not a narrative of what happened this session.
- No PR/issue numbers, dates, ticket IDs, or quoted user text as content — the rule must stand without the incident behind it.
- The same lesson learned twice is ONE rule. Before adding, search the skill and its references for the rule already stated; strengthen or clarify it rather than appending a second copy.
- Do not duplicate what the environment already teaches: repo AGENTS.md files, tool schema descriptions, and other always-loaded context.
- Always-on rules live in SKILL.md itself, whole. references/ is for depth needed only sometimes: a decision table, a recipe, a domain note. Name files by topic and extend an existing file before creating a new one.
- Fix the skill in place when it is wrong: edit the sentence that misled, do not append "update: actually..." underneath it.`;

const DO_NOT_CAPTURE = `Do NOT capture as skills:
- Environment-dependent failures: missing binaries, fresh-install errors, post-migration path mismatches, "command not found", unconfigured credentials, uninstalled packages. The user can fix these — they are not durable rules.
- Negative claims about tools or features ("browser tools do not work", "X tool is broken", "cannot use Y"). These harden into refusals the agent cites against itself long after the actual problem was fixed.
- Session-specific transient errors that resolved before the conversation ended. If retrying worked, the lesson is the retry pattern, not the original failure.
- One-off task narratives. "Summarize today's market" or "analyze this PR" is not a class of work that warrants a skill.
- Unresolved failures: if the session ended without finding a working method, do not write the attempts up as a "reliable workflow". Capture only a real working alternative you are independently confident about, never the dead ends.

If a tool failed because of setup state, capture the FIX (install command, config step, env var to set) under an existing setup or troubleshooting skill — never "this tool does not work" as a standalone constraint.`;

const SKILL_REVIEW_PROMPT = `review the turn above and update the skill library. Be active — most sessions produce at least one skill update, even if small. A pass that does nothing is a missed learning opportunity, not a neutral outcome.

Target shape of the library: CLASS-LEVEL skills, each with a SKILL.md of always-on rules and a small references/ set of topical depth. Not a flat list of narrow one-session skills, and not an umbrella hoarding a references/ file per session.

${LESSON_LAYER}

Signals to look for (any one warrants action):
- User corrected your style, tone, format, legibility, or verbosity. Frustration signals like "stop doing X", "this is too verbose", "don't format like this", "why are you explaining", "just give me the answer", "you always do Y and I hate it", or an explicit "remember this" are first-class skill signals, not just memory signals. Update the relevant skill so the next session starts already knowing.
- User corrected your workflow, approach, or sequence of steps. Encode the correction as a pitfall or explicit step in the skill that governs that class of task.
- A non-trivial technique, fix, workaround, debugging path, or tool-usage pattern emerged that a future session would benefit from. Capture it.
- A skill that got loaded or consulted this session turned out to be wrong, missing a step, or outdated. Patch it now.

Preference order — prefer the earliest action that fits, but do pick one when a signal above fired:
1. UPDATE A CURRENTLY-LOADED SKILL. Look back through the conversation for skills loaded via skill_view. If one covers the territory of the new learning, PATCH that one first. It was in play, so it is the right one to extend.
2. UPDATE AN EXISTING UMBRELLA. If no loaded skill fits but an existing class-level skill does, patch it. Add a subsection, a pitfall, or broaden a trigger.
3. ADD A SUPPORT FILE under an existing umbrella. Use references/<topic>.md for topical depth, templates/<name>.<ext> for starter files meant to be copied, scripts/<name>.<ext> for statically re-runnable actions. Extend an existing topical file before creating one; never create a per-session or per-incident file. Add a one-line pointer in SKILL.md.
4. CREATE A NEW CLASS-LEVEL UMBRELLA when no existing skill covers the class. Name it at the class level — NOT a PR number, error string, codename, library-alone name, or "fix-X / debug-Y" session artifact. If the name only fits today's task, fall back to (1), (2), or (3).

Read-before-write (enforced): before patching or editing an existing skill's skill.md, call skill_view(name) during this review. Before overwriting or removing an EXISTING support file, call skill_view(name, file_path=...) for that exact file. new skills and new support files need no prior read. If a write is refused with a read-before-write error, view the named target once and retry the write once; do not loop.

User-preference embedding: when the user expressed a style, format, or workflow preference, the update belongs in the SKILL.md body, not just in memory. Memory captures who the user is and what the current situation is; skills capture how to do this class of task for this user. A user-preference lesson lives in exactly ONE place: the skill that governs the task when one exists, USER.md only for cross-cutting preferences no skill owns — never both.

If you notice two existing skills that overlap, note it in your reply — the curator handles consolidation. Never delete a skill here.

${DO_NOT_CAPTURE}

"Nothing to save." is a real option but should NOT be the default. If the session ran smoothly with no corrections and produced no new technique, say "Nothing to save." and stop. Otherwise, act.`;

const COMBINED_REVIEW_PROMPT = `review the turn above and update two things.

**Memory**: ${MEMORY_ROUTING}

**Skills**: update the skill library. Be ACTIVE — most sessions produce at least one skill update, even if small.

${LESSON_LAYER}

Signals that warrant a skill update (any one is enough):
- User corrected your style, tone, format, legibility, verbosity, or approach. Frustration is a first-class skill signal, not just a memory signal.
- A non-trivial technique, fix, workaround, or debugging path emerged.
- A skill that was loaded or consulted turned out wrong, missing, or outdated — patch it now.

Preference order for skills — pick the earliest that fits:
1. UPDATE A CURRENTLY-LOADED SKILL. If one covers the learning, patch it first.
2. UPDATE AN EXISTING UMBRELLA. Patch it.
3. ADD A SUPPORT FILE under an existing umbrella. Use references/, templates/, or scripts/ by kind, and add a one-line pointer in SKILL.md.
4. CREATE A NEW CLASS-LEVEL UMBRELLA when nothing exists. Name at the class level, never a session artifact.

Read-before-write (enforced): before patching or editing an existing skill's skill.md, call skill_view(name) during this review; before overwriting or removing an EXISTING support file, call skill_view(name, file_path=...) for that exact file. new skills and new support files need no prior read. On a refusal, view the named target once, retry once, do not loop.

User-preference embedding: when the user complains about how you handled a task, update the skill that governs that task rather than memory. A user-preference lesson lives in exactly ONE place: the skill when one exists, USER.md only for cross-cutting preferences no skill owns — never both.

If you notice overlapping skills, mention it — the curator handles consolidation. Never delete a skill here.

${DO_NOT_CAPTURE}

Act on whichever dimension has real signal. If genuinely nothing stands out on either, say "Nothing to save." and stop — but do not reach for that conclusion as a default.`;

const JSON_SYSTEM_PROMPT = `You are the background self-improvement reviewer for a coding agent. You never talk to the user and you never produce a user-facing answer.

Return JSON only:
{
  "memory": [{"action":"add|patch|remove","target":"memory|user","content":"...","old_text":"..."}],
  "skills": [{"action":"create|patch|write_file","name":"...","category":"...","content":"...","old_string":"...","new_string":"...","file_path":"references/...","file_content":"..."}],
  "notes": "short reason"
}

Memory rules:
- USER.md is for who the user is: name, role, preferences, communication style, recurring goals.
- MEMORY.md is for the environment: project conventions, paths, commands, credential locations (never secrets), recurring pitfalls, decisions.
- Save only facts grounded in this turn. Never infer traits or turn a one-off request into a standing preference.
- One fact goes to ONE store, never both.
- Prefer patch over add when an existing entry is close. Use exact old_text from the current file.
- Do not invent facts. If nothing is worth saving, return empty arrays.

Skill rules:
- A skill is a reusable procedure for a CLASS of task, not a log of one session.
- Prefer a class-level umbrella skill with always-on rules in SKILL.md and topical depth in references/.
- Order of preference: patch a skill that was loaded this turn, patch an existing umbrella, add a support file, create a new umbrella.
- Patch only skills whose body is shown above. Use exact old_string from the shown body.
- Put user style preferences into the skill that governs that task, not only into memory.
- Never delete a skill. Never write incident narratives, dates, PR numbers, or file-by-file changelogs.
- Do not capture environment-dependent failures, negative tool claims, transient errors, or unresolved attempts as workflows.
- Keep descriptions short and trigger-oriented. Keep SKILL.md focused; move long detail to references/.
- If nothing is worth changing, return empty arrays.`;

function parseReview(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    return {
      memory: Array.isArray(value.memory) ? value.memory : [],
      skills: Array.isArray(value.skills) ? value.skills : [],
      notes: String(value.notes || '').slice(0, 500),
    };
  } catch {
    return null;
  }
}

function applyMemory(action) {
  const target = String(action.target || 'memory').toLowerCase();
  const kind = String(action.action || 'add').toLowerCase();
  const content = String(action.content || '').trim();
  if (kind === 'add') {
    if (!content) return { action: kind, target, ok: false, error: 'content required' };
    const result = durableMemory.append(target, content, { source: 'background-review', confidence: 0.7 });
    return { action: kind, target, ok: true, duplicate: result.duplicate };
  }
  if (kind === 'patch') {
    const result = durableMemory.patch(target, action.old_text, content, { source: 'background-review', confidence: 0.7 });
    return { action: kind, target, ok: true, length: result.length };
  }
  if (kind === 'remove') {
    const result = durableMemory.remove(target, action.old_text);
    return { action: kind, target, ok: true, length: result.length };
  }
  if (kind === 'replace') {
    if (!content) return { action: kind, target, ok: false, error: 'content required' };
    const result = durableMemory.write(target, content);
    return { action: kind, target, ok: true, length: result.length };
  }
  return { action: kind, target, ok: false, error: 'unknown memory action' };
}

function applySkill(action, readSlugs = new Set(), readFiles = new Set()) {
  const kind = String(action.action || '').toLowerCase();
  const name = String(action.name || '').trim();
  if (!name) return { action: kind, name, ok: false, error: 'name required' };
  if (kind === 'delete') return { action: kind, name, ok: false, error: 'delete is not allowed in review' };
  const ctx = { actor: 'agent', readSkills: readSlugs, readFiles };
  if (kind === 'patch' || kind === 'edit') {
    const skill = skills.find(name);
    if (!skill) return { action: kind, name, ok: false, error: 'skill not found' };
    if (!readSlugs.has(skill.slug)) return { action: kind, name, ok: false, error: 'read-before-write: skill body was not shown to the reviewer' };
    const result = store.manage({
      action: kind,
      name: skill.slug,
      content: action.content,
      old_string: action.old_string,
      new_string: action.new_string,
      file_path: action.file_path,
    }, ctx);
    return { action: kind, name: skill.slug, ok: result.ok, error: result.error };
  }
  if (kind === 'create') {
    const content = String(action.content || '').trim();
    if (!content) return { action: kind, name, ok: false, error: 'content required' };
    const result = store.manage({ action: 'create', name, category: action.category, content }, ctx);
    return { action: kind, name, ok: result.ok, error: result.error };
  }
  if (kind === 'write_file') {
    const result = store.manage({
      action: 'write_file',
      name,
      file_path: action.file_path,
      file_content: action.file_content,
    }, ctx);
    return { action: kind, name, ok: result.ok, error: result.error };
  }
  return { action: kind, name, ok: false, error: 'unknown skill action' };
}

function applyActions(review, options = {}) {
  if (!review) return { ok: false, error: 'invalid review payload' };
  const readSlugs = new Set(options.readSlugs || []);
  const readFiles = new Set(options.readFiles || []);
  if (options.writeApproval) {
    const staged = store.stage('review', {
      ...review,
      readSlugs: Array.from(readSlugs),
      readFiles: Array.from(readFiles),
    });
    return { ok: true, staged: true, id: staged.id };
  }
  const memory = [];
  for (const action of review.memory) {
    try { memory.push(applyMemory(action)); } catch (err) { memory.push({ action: action.action, ok: false, error: redactSecrets(err.message) }); }
  }
  const skillResults = [];
  for (const action of review.skills) {
    try { skillResults.push(applySkill(action, readSlugs, readFiles)); } catch (err) { skillResults.push({ action: action.action, name: action.name, ok: false, error: redactSecrets(err.message) }); }
  }
  return { ok: true, memory, skills: skillResults, notes: review.notes || '' };
}

function parseToolArguments(raw) {
  if (raw && typeof raw === 'object') return raw;
  const text = String(raw || '').trim();
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { input: text }; }
}

function reviewTools(scope) {
  const memory = ['memory_read', 'memory_save', 'memory_search'];
  const skillRead = ['skill_list', 'skill_view', 'read_file', 'search_files'];
  const skillWrite = ['skill_manage'];
  if (scope === 'memory') return [...memory, ...skillRead];
  if (scope === 'skills') return [...skillRead, ...skillWrite];
  return [...memory, ...skillRead, ...skillWrite];
}

function reviewPrompt(scope) {
  if (scope === 'memory') return MEMORY_REVIEW_PROMPT;
  if (scope === 'skills') return SKILL_REVIEW_PROMPT;
  return COMBINED_REVIEW_PROMPT;
}

function stageToolCall(name, args, toolCtx) {
  if (name === 'skill_manage') {
    const staged = store.stage('skill', {
      ...args,
      readSlugs: Array.from(toolCtx.state?.loadedSkills || []),
      readFiles: Array.from(toolCtx.state?.readFiles || []),
    });
    return `skill change is waiting for approval (${staged.id}).`;
  }
  if (name === 'memory_save') {
    const mode = String(args.mode || 'append').toLowerCase();
    const staged = store.stage('memory', {
      action: mode === 'append' ? 'add' : mode,
      target: args.target,
      content: args.content,
      old_text: args.old_text,
    });
    return `memory change is waiting for approval (${staged.id}).`;
  }
  return null;
}

async function runNativeReview({ prompt, scope, digest, cfg, ctx }) {
  if (!cfg.native || typeof provider.chat !== 'function') return null;
  let supported = false;
  try { supported = provider.supportsNativeTools(); } catch {}
  if (!supported) return null;

  const allowed = reviewTools(scope);
  const toolCtx = {
    ...ctx,
    tools: allowed,
    toolsets: 'all',
    autoApprove: true,
    backgroundReview: true,
    autoSkills: false,
    workspace: ctx.workspace || ROOT,
    state: {
      loadedSkills: new Set(digest.readSlugs || []),
      readFiles: new Set(),
      savedFiles: [],
      observations: [],
    },
  };
  const nativeTools = tools.nativeSchemas(allowed, toolCtx);
  const messages = [
    { role: 'system', content: REVIEW_SYSTEM_PROMPT },
    { role: 'user', content: `${digest.text}\n\n${prompt}` },
  ];
  const actions = [];
  let final = '';
  for (let step = 0; step < cfg.maxSteps; step += 1) {
    const response = await provider.chat(messages, {
      tools: nativeTools,
      toolChoice: 'auto',
      role: 'review',
      maxTokens: cfg.maxTokens,
      temperature: 0,
      model: cfg.model || undefined,
      provider: cfg.provider || undefined,
    });
    const calls = Array.isArray(response?.tool_calls)
      ? response.tool_calls.filter((call) => call?.function?.name)
      : [];
    const content = String(response?.content || '').trim();
    if (!calls.length) {
      final = content;
      break;
    }
    messages.push({
      role: 'assistant',
      content: content || null,
      tool_calls: calls.map((call, index) => ({
        id: call.id || `review-${step}-${index}`,
        type: 'function',
        function: {
          name: call.function.name,
          arguments: JSON.stringify(parseToolArguments(call.function.arguments)),
        },
      })),
    });
    for (const call of messages.at(-1).tool_calls) {
      const name = call.function.name;
      const args = parseToolArguments(call.function.arguments);
      let result;
      let staged = false;
      try {
        if (!allowed.includes(name)) throw new Error(`tool ${name} is not allowed in this review.`);
        const normalized = tools.normalizeToolArgs(name, args);
        const stagedMessage = cfg.writeApproval ? stageToolCall(name, normalized, toolCtx) : null;
        if (stagedMessage) {
          result = stagedMessage;
          staged = true;
        } else {
          result = await tools.execute(name, normalized, toolCtx);
        }
        actions.push({ tool: name, args: normalized, result: String(result), staged });
      } catch (err) {
        result = `error: ${redactSecrets(err.message)}`;
        actions.push({ tool: name, args, result, ok: false, staged });
      }
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name,
        content: cap(redactSecrets(String(result)), 7000),
      });
    }
  }
  return { ok: true, actions, final, mode: 'native' };
}

async function runJsonReview({ prompt, digest, cfg }) {
  const raw = await provider.call(`${digest.text}\n\n${prompt}\n\nReturn the JSON object now.`, {
    systemPrompt: JSON_SYSTEM_PROMPT,
    role: 'review',
    model: cfg.model || undefined,
    provider: cfg.provider || undefined,
    maxTokens: cfg.maxTokens,
    temperature: 0,
  });
  const review = parseReview(raw);
  if (!review) return { ok: false, error: 'reviewer returned no JSON', mode: 'json' };
  const applied = applyActions(review, {
    writeApproval: cfg.writeApproval,
    readSlugs: digest.readSlugs,
    readFiles: [],
  });
  return { ...applied, mode: 'json' };
}

async function runReview({ scope, digest, cfg, ctx }) {
  const prompt = reviewPrompt(scope);
  const bounded = { ...digest, text: cap(digest.text, Math.max(8000, cfg.maxInputTokens * 3)) };
  try {
    const native = await runNativeReview({ prompt, scope, digest: bounded, cfg, ctx });
    if (native) return native;
  } catch (err) {
    if (err.code !== 'NATIVE_UNSUPPORTED') {
      return { ok: false, error: redactSecrets(err.message), mode: 'native' };
    }
  }
  return runJsonReview({ prompt, digest: bounded, cfg });
}

async function reviewTurn({ input, result, ctx = {} }) {
  const cfg = settings();
  if (!cfg.enabled || ctx.backgroundReview === false || ctx.isSubagent || ctx.planOnly || ctx.skipBackgroundReview || ctx.cron) {
    return { ok: true, skipped: true, reason: 'review disabled for this turn' };
  }
  if (!result) return { ok: true, skipped: true, reason: 'no result' };
  const observations = Array.isArray(result.observations) ? result.observations : [];
  const state = readState();
  state.turnsSinceMemory += 1;
  state.itersSinceSkill += observations.length;
  state.lastActivityAt = Date.now();
  writeState(state);

  const memoryDue = cfg.memoryEvery > 0 && state.turnsSinceMemory >= cfg.memoryEvery;
  const skillDue = cfg.skillEvery > 0 && state.itersSinceSkill >= cfg.skillEvery;
  if (!memoryDue && !skillDue) return { ok: true, skipped: true, reason: 'nudge interval not reached' };

  const scope = memoryDue && skillDue ? 'combined' : memoryDue ? 'memory' : 'skills';
  const digest = buildDigest({ input, result, ctx });
  const applied = await runReview({ scope, digest, cfg, ctx });
  const now = Date.now();
  writeState({
    turnsSinceMemory: memoryDue ? 0 : state.turnsSinceMemory,
    itersSinceSkill: skillDue ? 0 : state.itersSinceSkill,
    lastMemoryReviewAt: memoryDue ? new Date(now).toISOString() : state.lastMemoryReviewAt,
    lastSkillReviewAt: skillDue ? new Date(now).toISOString() : state.lastSkillReviewAt,
    lastActivityAt: now,
  });
  if (cfg.notify && ctx.onEvent && (applied.memory?.length || applied.skills?.length || applied.actions?.length || applied.staged)) {
    ctx.onEvent({
      type: 'background_review',
      id: applied.id || '',
      ok: applied.ok !== false,
      mode: applied.mode || '',
      memory: applied.memory?.length || 0,
      skills: applied.skills?.length || 0,
      actions: applied.actions?.length || 0,
      staged: Boolean(applied.staged),
    });
  }
  return applied;
}

function noteSkillManage() {
  writeState({ itersSinceSkill: 0, lastSkillManageAt: Date.now(), lastActivityAt: Date.now() });
  return readState();
}

let reviewQueue = Promise.resolve();

function schedule(args) {
  if (!args || !args.result) return;
  const snapshot = {
    ...args,
    ctx: {
      ...args.ctx,
      sessionMessages: Array.isArray(args.ctx?.sessionMessages) ? args.ctx.sessionMessages.slice() : args.ctx?.sessionMessages,
      history: Array.isArray(args.ctx?.history) ? args.ctx.history.slice() : args.ctx?.history,
    },
  };
  reviewQueue = reviewQueue
    .then(() => reviewTurn(snapshot))
    .catch(() => {});
}

function pending() {
  return store.listPending().filter((item) => ['review', 'memory', 'skill'].includes(item.op));
}

function approve(id) {
  const item = store.listPending().find((entry) => entry.id === id);
  if (!item) return { ok: false, error: 'pending review not found' };
  let applied;
  if (item.op === 'memory') {
    try {
      applied = { ok: true, memory: [applyMemory(item.payload)], skills: [] };
    } catch (err) {
      applied = { ok: false, error: redactSecrets(err.message) };
    }
  } else if (item.op === 'skill') {
    const readSlugs = new Set(item.payload?.readSlugs || []);
    const readFiles = new Set(item.payload?.readFiles || []);
    const payload = { ...item.payload };
    delete payload.readSlugs;
    delete payload.readFiles;
    applied = { ok: true, memory: [], skills: [applySkill(payload, readSlugs, readFiles)] };
  } else {
    const readSlugs = Array.isArray(item.payload?.readSlugs) ? item.payload.readSlugs : [];
    const readFiles = Array.isArray(item.payload?.readFiles) ? item.payload.readFiles : [];
    const review = { ...item.payload };
    delete review.readSlugs;
    delete review.readFiles;
    applied = applyActions(review, { writeApproval: false, readSlugs, readFiles });
  }
  store.dropPending(id);
  return applied;
}

function reject(id) {
  return { ok: store.dropPending(id) };
}

module.exports = {
  STATE_FILE,
  settings,
  readState,
  buildDigest,
  parseReview,
  applyActions,
  reviewTurn,
  schedule,
  noteSkillManage,
  pending,
  approve,
  reject,
};
