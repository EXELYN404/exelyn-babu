'use strict';

const fs = require('fs');
const path = require('path');
const evidence = require('./evidence');

const WRITE_TOOLS = new Set([
  'write_file', 'write_json', 'append_file', 'prepend_file',
  'copy_file', 'move_file', 'make_dir',
]);

function isInside(file, root) {
  if (!file || !root) return false;
  const target = path.resolve(String(file));
  const base = path.resolve(String(root));
  return target === base || target.startsWith(base + path.sep);
}

function targetFromArgs(name, args = {}) {
  if (!WRITE_TOOLS.has(String(name || ''))) return '';
  for (const key of ['path', 'file', 'target', 'destination', 'to']) {
    const value = args && args[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function snapshot(root) {
  const entries = new Set();
  try {
    const walk = (dir, depth) => {
      if (depth < 0) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        entries.add(path.resolve(full));
        if (entry.isDirectory()) walk(full, depth - 1);
      }
    };
    walk(path.resolve(root), 4);
  } catch {}
  return entries;
}

function create({ input, ctx = {}, workspaceState = null }) {
  const state = workspaceState || {};
  const newProject = Boolean(ctx.creationMode
    && (state.newProject === true || require('./workspace_state').isNewProjectRequest(input)));
  return {
    goal: String(input || '').trim(),
    newProject,
    target: ctx.creationTarget || (newProject && state.empty ? state.root : null),
    root: state.root || ctx.workspace || process.cwd(),
    initialEntries: newProject ? [...snapshot(state.root || ctx.workspace || process.cwd())] : [],
    startedAt: Date.now(),
  };
}

function createdPaths(state, ctx = {}) {
  const contract = state?.taskContract || ctx.taskContract;
  const root = contract?.target || contract?.root || ctx.creationTarget || ctx.workspace;
  return [...new Set((state?.createdFiles || []).map((file) => path.resolve(String(file))).filter((file) => isInside(file, root)))];
}

function createdFromDisk(contract) {
  if (!contract || !contract.newProject || !contract.target) return [];
  const before = new Set((contract.initialEntries || []).map((file) => path.resolve(String(file))));
  const created = [];
  try {
    const walk = (dir, depth) => {
      if (depth < 0) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const full = path.resolve(path.join(dir, entry.name));
        if (entry.isFile() && !before.has(full)) created.push(full);
        if (entry.isDirectory()) walk(full, depth - 1);
      }
    };
    walk(path.resolve(contract.target), 4);
  } catch {}
  return created;
}

function targetHasFiles(target) {
  try {
    for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      if (entry.isFile()) return true;
      if (entry.isDirectory() && targetHasFiles(path.join(target, entry.name))) return true;
    }
  } catch {}
  return false;
}

function gate(state, ctx = {}) {
  const contract = state?.taskContract || ctx.taskContract;
  if (!contract || !contract.newProject || ctx.taskContractGate === false) return { ok: true };
  const target = contract.target || ctx.creationTarget;
  const created = [...new Set([...createdPaths(state, ctx), ...createdFromDisk(contract)])];
  if (!created.length) {
    return {
      ok: false,
      kind: 'contract',
      message: [
        'TASK CONTRACT FAILED: this is a NEW PROJECT request, but no new project file was created.',
        `Target: ${target || '(unknown)'}`,
        'Existing files in the workspace are NOT the requested deliverable. Reading or matching them does not complete the task.',
        'Create the first file with write_file under the target now, then implement and verify it.',
      ].join('\n'),
    };
  }
  if (target && !targetHasFiles(target)) {
    return {
      ok: false,
      kind: 'contract',
      message: [
        'TASK CONTRACT FAILED: the new project target is still empty.',
        `Target: ${target}`,
        'Write the project files under this target before answering final.',
      ].join('\n'),
    };
  }
  const ledger = state.evidenceLedger || evidence.derive(state.observations || []);
  const mutation = ledger.lastMutation;
  const verification = ledger.lastVerification;
  if (!mutation || !mutation.ok) {
    return {
      ok: false,
      kind: 'contract',
      message: [
        'TASK CONTRACT FAILED: no successful file mutation was recorded for the new project.',
        'Create or edit the project files with write_file/edit_file, then verify them.',
      ].join('\n'),
    };
  }
  if (!verification || !verification.ok || Number(verification.seq || 0) < Number(mutation.seq || 0)) {
    return {
      ok: false,
      kind: 'contract',
      message: [
        'TASK CONTRACT FAILED: the new project has not been verified after the last change.',
        'Run a real check (test, build, syntax check, or smoke run) and report its result before answering final.',
      ].join('\n'),
    };
  }
  return { ok: true };
}

function render(contract) {
  if (!contract || !contract.newProject) return '';
  return [
    '## NEW PROJECT CONTRACT',
    `Goal: ${contract.goal}`,
    `Target: ${contract.target || '(workspace root)'}`,
    'Rules:',
    '- Existing files in the workspace are not the requested project and are not evidence of completion.',
    '- Create new files under the target. Do not copy an unrelated project and call it done.',
    '- Run a real verification after the last change before claiming completion.',
  ].join('\n');
}

module.exports = { create, gate, render, targetFromArgs, createdPaths, createdFromDisk, isInside, WRITE_TOOLS };
