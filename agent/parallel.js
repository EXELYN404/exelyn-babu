'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const MAX_TASKS = 4;

function git(args, cwd, options = {}) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).trim();
}

function gitRoot(cwd) {
  try {
    return git(['rev-parse', '--show-toplevel'], cwd);
  } catch {
    return null;
  }
}

function branchName(index) {
  return `exelyn/parallel-${Date.now().toString(36)}-${index}`;
}

function cap(text, max = 6000) {
  const value = String(text || '');
  return value.length > max ? `${value.slice(0, max)}\n… (${value.length - max} karakter dipotong)` : value;
}

function normalizeTasks(tasks) {
  return (Array.isArray(tasks) ? tasks : [])
    .map((task) => (typeof task === 'string' ? task : task && (task.task || task.prompt)))
    .map((task) => String(task || '').trim())
    .filter(Boolean)
    .slice(0, MAX_TASKS);
}

async function runSequential(tasks, ctx = {}) {
  const loop = require('./modern_loop');
  const results = [];
  for (const task of tasks) {
    const result = await loop.run(task, {
      ...ctx,
      history: [],
      isSubagent: true,
      maxSteps: Math.max(1, Math.min(5, Number(ctx.maxSteps) || 3)),
      onEvent: (event) => ctx.onEvent && ctx.onEvent({ ...event, subagent: true }),
    });
    results.push({ task, ok: result.success !== false, output: result.output || result.error || '', files: result.savedFiles || [] });
  }
  return { mode: 'sequential', results, merged: false };
}

async function runTasks(tasks, ctx = {}) {
  const list = normalizeTasks(tasks);
  if (list.length < 2) return runSequential(list, ctx);
  const workspace = path.resolve(ctx.workspace || process.cwd());
  const root = gitRoot(workspace);
  if (!root) return runSequential(list, ctx);
  const base = git(['rev-parse', 'HEAD'], root);
  const worktreeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-parallel-'));
  const branches = list.map((_, index) => branchName(index));
  const worktrees = branches.map((_, index) => path.join(worktreeRoot, `task-${index + 1}`));
  const loop = require('./modern_loop');
  const results = [];
  try {
    for (let index = 0; index < list.length; index += 1) {
      git(['worktree', 'add', '-b', branches[index], worktrees[index], base], root);
    }
    if (ctx.onEvent) ctx.onEvent({ type: 'parallel_start', tasks: list, branches });
    const runs = list.map((task, index) => (async () => {
      const result = await loop.run(task, {
        ...ctx,
        workspace: worktrees[index],
        history: [],
        isSubagent: true,
        maxSteps: Math.max(1, Math.min(5, Number(ctx.maxSteps) || 3)),
        onEvent: (event) => ctx.onEvent && ctx.onEvent({ ...event, subagent: true, parallelTask: index + 1 }),
      });
      return { task, index, ok: result.success !== false, output: result.output || result.error || '', files: result.savedFiles || [] };
    })());
    const completed = await Promise.all(runs);
    for (const item of completed) {
      const worktree = worktrees[item.index];
      const branch = branches[item.index];
      try {
        git(['add', '-A'], worktree);
        const dirty = git(['status', '--porcelain'], worktree);
        if (dirty) {
          git(['-c', 'user.name=Exelyn Agent', '-c', 'user.email=agent@exelyn.local', 'commit', '-m', `parallel: ${item.task.slice(0, 72)}`], worktree);
          item.commit = git(['rev-parse', 'HEAD'], worktree);
        }
      } catch (err) {
        item.error = err.message;
      }
      results.push(item);
    }
    const merged = [];
    for (const item of results) {
      if (!item.commit) continue;
      try {
        git(['merge', '--no-ff', '--no-edit', branches[item.index]], root);
        merged.push(item.index + 1);
      } catch (err) {
        try { git(['merge', '--abort'], root); } catch {}
        try {
          const patch = git(['diff', '--binary', `${base}..${branches[item.index]}`], root);
          if (patch) {
            execFileSync('git', ['-C', root, 'apply', '--3way', '-'], { input: patch, encoding: 'utf8' });
            merged.push(item.index + 1);
          }
        } catch (applyError) {
          item.error = `merge gagal: ${applyError.message}`;
        }
      }
    }
    if (ctx.onEvent) ctx.onEvent({ type: 'parallel_done', results: results.map((item) => ({ task: item.task, ok: item.ok, merged: Boolean(item.commit), error: item.error })) });
    return {
      mode: 'worktree',
      results,
      merged: merged.length === results.filter((item) => item.commit).length,
      summary: results.map((item, index) => `${index + 1}. ${item.ok ? 'OK' : 'FAIL'} ${item.task}\n${cap(item.output, 1800)}`).join('\n\n'),
    };
  } finally {
    for (let index = 0; index < worktrees.length; index += 1) {
      try { git(['worktree', 'remove', '--force', worktrees[index]], root); } catch {}
      try { git(['branch', '-D', branches[index]], root); } catch {}
    }
    fs.rmSync(worktreeRoot, { recursive: true, force: true });
  }
}

module.exports = { runTasks, runSequential, normalizeTasks, gitRoot, MAX_TASKS };
