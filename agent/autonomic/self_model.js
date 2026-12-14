'use strict';

const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const telemetry = require('./telemetry');

function safeRequire(modulePath) {
  try { return require(modulePath); } catch { return null; }
}

function listModules() {
  const agentDir = path.join(paths.ROOT, 'agent');
  try {
    const top = fs.readdirSync(agentDir)
      .filter((name) => name.endsWith('.js'))
      .sort();
    const nested = fs.readdirSync(agentDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name === 'autonomic')
      .flatMap((entry) => fs.readdirSync(path.join(agentDir, entry.name))
        .filter((name) => name.endsWith('.js'))
        .map((name) => `${entry.name}/${name}`));
    return [...top, ...nested].sort();
  } catch {
    return [];
  }
}

function listTools() {
  const tools = safeRequire('../modern_tools');
  if (!tools || typeof tools.allTools !== 'function') return [];
  try {
    return tools.allTools().map((tool) => tool.name).filter(Boolean).sort();
  } catch {
    return [];
  }
}

function listSkills() {
  const skills = safeRequire('../skills');
  if (!skills || typeof skills.list !== 'function') return [];
  try {
    return skills.list().map((skill) => skill.slug || skill.name).filter(Boolean).sort();
  } catch {
    return [];
  }
}

function packageInfo() {
  return paths.readJson(path.join(paths.ROOT, 'package.json'), {}) || {};
}

function snapshot() {
  if (!paths.enabled()) return null;
  paths.ensure();
  const pkg = packageInfo();
  const previous = paths.readJson(paths.FILES.selfModel, {}) || {};
  const model = {
    version: 1,
    generatedAt: new Date().toISOString(),
    root: paths.ROOT,
    name: pkg.name || 'exelyn-babu',
    packageVersion: pkg.version || '',
    modules: listModules(),
    tools: listTools(),
    skills: listSkills(),
    health: telemetry.health(),
    weaknesses: telemetry.weaknesses(10),
    lastEvolution: previous.lastEvolution || null,
    evolutionCount: Number(previous.evolutionCount) || 0,
  };
  paths.writeJson(paths.FILES.selfModel, model);
  return model;
}

function read() {
  return paths.readJson(paths.FILES.selfModel, null);
}

function update(patch = {}) {
  const current = read() || snapshot() || {};
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
  paths.writeJson(paths.FILES.selfModel, next);
  return next;
}

function status() {
  const model = read() || snapshot();
  if (!model) return { enabled: false };
  return {
    file: paths.FILES.selfModel,
    generatedAt: model.generatedAt,
    modules: model.modules.length,
    tools: model.tools.length,
    skills: model.skills.length,
    health: model.health,
    weaknesses: (model.weaknesses || []).slice(0, 5),
    evolutionCount: model.evolutionCount || 0,
    lastEvolution: model.lastEvolution || null,
  };
}

module.exports = { snapshot, read, update, status };
