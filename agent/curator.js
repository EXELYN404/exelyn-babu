'use strict';

const fs = require('fs');
const path = require('path');
const skills = require('./skills');
const store = require('./skill_store');

const STATE_FILE = path.join(skills.DIR, '.curator_state.json');

function num(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function settings() {
  return {
    enabled: process.env.EXELYN_CURATOR !== '0',
    intervalDays: num('EXELYN_CURATOR_INTERVAL_DAYS', 7),
    idleHours: num('EXELYN_CURATOR_IDLE_HOURS', 2),
    staleDays: num('EXELYN_CURATOR_STALE_DAYS', 30),
    archiveDays: num('EXELYN_CURATOR_ARCHIVE_DAYS', 90),
    consolidate: process.env.EXELYN_CURATOR_CONSOLIDATE !== '0',
    max: num('EXELYN_CURATOR_MAX', 20),
  };
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(patch) {
  const next = { ...readState(), ...patch };
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const tmp = `${STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, STATE_FILE);
  return next;
}

function ageDays(iso, now = Date.now()) {
  const time = Date.parse(iso || '');
  if (!Number.isFinite(time)) return 0;
  return Math.max(0, (now - time) / 86400000);
}

function isAgentSkill(skill) {
  const item = store.entry(skill.slug);
  if (item && item.created_by) return item.created_by === 'agent';
  return skill.createdBy === 'agent' || skill.auto === true;
}

function referencedByScheduler(skill) {
  try {
    const jobs = require('./scheduler').list();
    const needle = String(skill.slug || skill.name || '').toLowerCase();
    return jobs.some((job) => String(job.task || '').toLowerCase().includes(needle));
  } catch {
    return false;
  }
}

function status(now = Date.now()) {
  const cfg = settings();
  const state = readState();
  const items = skills.list()
    .filter((skill) => !skill.legacy)
    .map((skill) => {
      const item = store.entry(skill.slug) || {};
      const last = item.last_used_at || skill.lastUsed || skill.updated || skill.created || '';
      const age = ageDays(last, now);
      let next = item.state || 'active';
      if (item.archived_at) next = 'archived';
      else if (age >= cfg.archiveDays) next = 'archive-due';
      else if (age >= cfg.staleDays) next = 'stale-due';
      return {
        name: skill.name,
        slug: skill.slug,
        created_by: item.created_by || skill.createdBy || 'unknown',
        state: next,
        age_days: Math.round(age * 10) / 10,
        pinned: Boolean(item.pinned),
        locked: Boolean(item.locked),
        last_used_at: last,
        uses: item.use_count || skill.uses || 0,
      };
    })
    .sort((a, b) => b.age_days - a.age_days);
  return { settings: cfg, state, items, archived: store.listArchived() };
}

function consolidate(now = Date.now()) {
  void now;
  const candidates = skills.list()
    .filter((skill) => !skill.legacy && isAgentSkill(skill))
    .filter((skill) => !store.isLocked(skill.slug))
    .slice(0, 40);
  if (candidates.length < 3) return { ok: true, skipped: true, reason: 'not enough agent-created skills' };
  const provider = require('../provider/router');
  const prompt = `You are the skill curator for a coding agent. Review the agent-created skills below and decide whether any should be consolidated into a class-level umbrella skill.

Rules:
- Prefer a small number of class-level umbrella skills over many narrow task skills.
- Keep each umbrella SKILL.md focused on always-on rules; put topical depth in references/.
- Never delete a skill. To remove one, archive it and record absorbed_into.
- Only act when there is clear overlap or drift. Doing nothing is valid.
- Reply with JSON only: {"actions":[{"action":"create|patch|archive","name":"...","category":"...","content":"...","old_string":"...","new_string":"...","absorbed_into":"..."}],"notes":"..."}

SKILLS:
${candidates.map((skill) => `## ${skill.slug}\n${String(skill.body || '').slice(0, 1200)}`).join('\n\n')}`;
  return provider.call(prompt, {
    systemPrompt: 'You are a conservative skill librarian. Return valid JSON only.',
    role: 'curator',
    maxTokens: 1600,
    temperature: 0,
  }).then((raw) => {
    const match = String(raw || '').match(/\{[\s\S]*\}/);
    if (!match) return { ok: false, error: 'curator returned no JSON' };
    const parsed = JSON.parse(match[0]);
    const actions = Array.isArray(parsed.actions) ? parsed.actions : [];
    const applied = [];
    for (const action of actions) {
      const kind = String(action.action || '').toLowerCase();
      if (kind === 'archive') {
        const result = store.archive(action.name, `consolidated into ${action.absorbed_into || 'umbrella'}`);
        applied.push({ action: kind, name: action.name, ok: result.ok, error: result.error });
      } else if (kind === 'create' || kind === 'patch') {
        const result = store.manage({
          action: kind,
          name: action.name,
          category: action.category,
          content: action.content,
          old_string: action.old_string,
          new_string: action.new_string,
        }, { actor: 'curator', forceSkillWrite: true });
        applied.push({ action: kind, name: action.name, ok: result.ok, error: result.error });
      }
    }
    return { ok: true, actions: applied, notes: String(parsed.notes || '') };
  }).catch((err) => ({ ok: false, error: err.message }));
}

function touch(now = Date.now()) {
  writeState({ lastActivityAt: now });
  return now;
}

async function run(options = {}) {
  const cfg = settings();
  if (!cfg.enabled) return { ok: true, skipped: true, reason: 'disabled' };
  const now = Number(options.now) || Date.now();
  const state = readState();
  if (!state.lastRunAt) {
    writeState({ lastRunAt: now, lastActivityAt: now, lastStatus: 'seeded' });
    return { ok: true, skipped: true, reason: 'seeded first run' };
  }
  const sinceLast = (now - Number(state.lastRunAt)) / 86400000;
  if (!options.force && sinceLast < cfg.intervalDays) {
    return { ok: true, skipped: true, reason: `interval ${cfg.intervalDays}d not reached` };
  }
  if (!options.force && state.lastActivityAt && (now - Number(state.lastActivityAt)) / 3600000 < cfg.idleHours) {
    return { ok: true, skipped: true, reason: `idle ${cfg.idleHours}h not reached` };
  }

  const changes = [];
  const candidates = skills.list()
    .filter((skill) => !skill.legacy && isAgentSkill(skill))
    .filter((skill) => !store.isLocked(skill.slug))
    .filter((skill) => !referencedByScheduler(skill))
    .slice(0, cfg.max);

  if (options.dryRun) {
    return { ok: true, dryRun: true, changes: candidates.map((skill) => ({ name: skill.name, slug: skill.slug, state: status(now).items.find((item) => item.slug === skill.slug)?.state })) };
  }

  if (candidates.length) store.snapshot('curator-run');
  for (const skill of candidates) {
    const item = store.entry(skill.slug) || {};
    if (item.pinned) continue;
    const last = item.last_used_at || skill.lastUsed || skill.updated || skill.created || '';
    const age = ageDays(last, now);
    if (item.state === 'archived') continue;
    if (age >= cfg.archiveDays) {
      const result = store.archive(skill.slug, `unused ${Math.round(age)} days`);
      changes.push({ action: 'archive', name: skill.name, ok: result.ok, error: result.error });
    } else if (age >= cfg.staleDays && item.state !== 'stale') {
      store.setFlag(skill.slug, 'state', 'stale');
      changes.push({ action: 'stale', name: skill.name, ok: true });
    } else if (age < cfg.staleDays && item.state === 'stale') {
      store.setFlag(skill.slug, 'state', 'active');
      changes.push({ action: 'revive', name: skill.name, ok: true });
    }
  }

  let consolidation = null;
  if (cfg.consolidate) consolidation = await consolidate(now);

  writeState({ lastRunAt: now, lastStatus: 'ok', lastChanges: changes.length, lastConsolidation: consolidation });
  return { ok: true, changes, consolidation, scanned: candidates.length };
}

function pin(name) { return store.setFlag(name, 'pinned', true); }
function unpin(name) { return store.setFlag(name, 'pinned', false); }
function lock(name) { return store.setFlag(name, 'locked', true); }
function unlock(name) { return store.setFlag(name, 'locked', false); }
function archive(name) { return store.archive(name, 'manual'); }
function restore(name) { return store.restore(name); }
function rollback(id) {
  const value = String(id || '');
  if (value.startsWith('entry-')) return store.rollbackEntry(value);
  const item = store.ledger(1000).find((entry) => entry.id === value);
  if (item?.evidence?.backup) return store.rollbackEntry(item.evidence.backup);
  return store.rollback(value);
}
function snapshots() { return store.listSnapshots(); }
function ledger(limit) { return store.ledger(limit); }

function format(report) {
  if (!report || report.skipped) return `Curator: ${report?.reason || 'skipped'}`;
  const lines = [`Curator scanned ${report.scanned || 0} skill(s).`];
  for (const change of report.changes || []) lines.push(`- ${change.action} ${change.name}${change.error ? `: ${change.error}` : ''}`);
  if (report.consolidation) lines.push(`Consolidation: ${report.consolidation.ok ? `${(report.consolidation.actions || []).length} action(s)` : report.consolidation.error}`);
  return lines.join('\n');
}

let timer = null;

function start() {
  if (timer || process.env.NODE_TEST_CONTEXT) return timer;
  run().catch(() => {});
  timer = setInterval(() => run().catch(() => {}), 3600000);
  timer.unref?.();
  return timer;
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = {
  STATE_FILE,
  settings,
  status,
  touch,
  run,
  consolidate,
  pin,
  unpin,
  lock,
  unlock,
  archive,
  restore,
  rollback,
  snapshots,
  ledger,
  format,
  start,
  stop,
};
