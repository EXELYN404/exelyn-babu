'use strict';

const fs = require('fs');
const path = require('path');
const missions = require('./missions');
const missionRunner = require('./mission_runner');
const reports = require('./reports');
const triggers = require('./triggers');
const repair = require('./repair_engine');

const SKIP = /^(?:node_modules|\.git|\.agents|\.openhands|skills|dist|build|coverage|memory|logs|output|\.exelyn|\.next|vendor)$/;
const SOURCE = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|php|rb|md|json|ya?ml)$/i;

function walk(root, out = [], limit = 4000) {
  if (out.length >= limit) return out;
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (out.length >= limit) break;
    if (SKIP.test(entry.name)) continue;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) walk(full, out, limit);
    else if (entry.isFile() && SOURCE.test(entry.name)) out.push(full);
  }
  return out;
}

function scan(workspace, options = {}) {
  const root = path.resolve(workspace || process.cwd());
  const opportunities = [];
  const files = walk(root);
  for (const file of files) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!/\b(?:TODO|FIXME|HACK|XXX)\b/.test(line)) continue;
      opportunities.push({
        kind: 'todo',
        file: path.relative(root, file),
        line: index + 1,
        text: line.trim().slice(0, 300),
        risk: 'low',
        score: 50,
      });
      if (opportunities.length >= Number(options.limit || 40)) break;
    }
    if (opportunities.length >= Number(options.limit || 40)) break;
  }
  const testCommand = repair.detectCommand(root);
  return { ok: true, workspace: root, files: files.length, testCommand, opportunities };
}

async function run(options = {}) {
  const workspace = path.resolve(options.workspace || process.cwd());
  const recent = missions.list(100).find((item) => {
    if (item.source !== 'maintenance-scout' || item.workspace !== workspace) return false;
    return Date.now() - Date.parse(item.updatedAt || item.createdAt || 0) < (Number(options.dedupeMs) || 6 * 60 * 60 * 1000);
  });
  if (recent && !options.force) {
    return { ok: true, status: 'cooldown', workspace, opportunities: [], missions: [recent], results: [], report: null };
  }
  const found = scan(workspace, options);
  const selected = found.opportunities
    .filter((item) => item.kind === 'todo')
    .slice(0, Math.max(1, Number(options.max) || 2));
  if (!selected.length) {
    return { ...found, status: 'clean', missions: [], report: reports.make({ feature: 'maintenance', status: 'success', summary: 'No maintenance opportunity found.', notify: false }) };
  }
  const created = [];
  for (const item of selected) {
    const mission = missions.create({
      dedupeMs: Number(options.dedupeMs) || 6 * 60 * 60 * 1000,
      kind: 'maintenance',
      goal: `Resolve ${item.kind} at ${item.file}:${item.line}: ${item.text}\nMake the smallest safe change, preserve behavior, and verify with tests.`,
      workspace,
      source: 'maintenance-scout',
      priority: 30,
      risk: 'low',
      command: found.testCommand,
      maxAttempts: 2,
      context: { opportunity: item },
    });
    created.push(mission);
  }
  triggers.emit('maintenance.discovered', { workspace, key: created.map((item) => item.id).join(','), count: created.length });
  const results = [];
  const executable = created.filter((mission) => !mission.duplicate);
  if (options.execute !== false) {
    for (const mission of executable) {
      if (options.run || options.apply) {
        results.push(await missionRunner.run(mission, { ...options, run: options.run, workspace, autoContinueRounds: 3 }));
      }
    }
  }
  const report = reports.make({
    feature: 'maintenance',
    status: results.some((item) => item && item.ok === false) ? 'failed' : 'success',
    summary: `${created.length} maintenance mission(s) discovered; ${results.length} executed.`,
    detail: selected.map((item) => `${item.file}:${item.line} ${item.text}`).join('\n'),
    actions: created.map((item) => `mission ${item.id}`),
    files: selected.map((item) => item.file),
    risk: 'low',
    notify: created.length > 0,
  });
  return { ...found, status: 'discovered', missions: created, results, report };
}

module.exports = { scan, run, walk };
