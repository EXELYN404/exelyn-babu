'use strict';

const crypto = require('crypto');
const store = require('./store');
const incidents = require('./incidents');
const reports = require('./reports');

const FILE = 'lessons';

function read() {
  const value = store.readJson(FILE, []);
  return Array.isArray(value) ? value : [];
}

function write(items) {
  return store.writeJson(FILE, (Array.isArray(items) ? items : []).slice(-500));
}

function record(mission = {}, result = {}) {
  const lesson = {
    id: `lesson-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    at: new Date().toISOString(),
    mission: mission.id || '',
    kind: mission.kind || 'mission',
    goal: String(mission.goal || '').slice(0, 2000),
    outcome: result.ok ? 'success' : 'failure',
    attempts: Number(mission.attempts) || 0,
    strategy: result.committee ? 'committee' : 'single',
    error: String(result.error || '').slice(0, 1200),
    files: Array.isArray(result.savedFiles) ? result.savedFiles.slice(0, 50) : [],
  };
  write([...read(), lesson]);
  if (!result.ok) {
    try {
      incidents.record({
        feature: `mission:${mission.kind || 'mission'}`,
        status: 'failed',
        summary: lesson.error || 'mission failed',
        error: lesson.error,
        actions: [],
        files: lesson.files,
      });
    } catch {}
  }
  return lesson;
}

function run(options = {}) {
  const apply = options.apply !== false;
  let mined = { created: [], incidents: 0 };
  if (apply) {
    try { mined = incidents.mineSkills({ minOccurrences: Number(options.minOccurrences) || 2 }); } catch {}
  }
  const lessons = read();
  const failures = lessons.filter((item) => item.outcome === 'failure');
  const report = reports.make({
    feature: 'learning',
    status: 'success',
    summary: `${lessons.length} lesson(s); ${failures.length} failure pattern(s); ${mined.created.length} skill(s) promoted.`,
    detail: failures.slice(-8).map((item) => `${item.kind}: ${item.error || item.goal}`).join('\n'),
    actions: mined.created.map((item) => `skill ${item.slug || item.name}`),
    notify: mined.created.length > 0,
  });
  return { ok: true, lessons: lessons.length, failures: failures.length, mined, report };
}

module.exports = { FILE, read, record, run };
