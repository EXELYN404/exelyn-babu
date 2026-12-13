'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const MAX_TASKS = Math.max(1, Math.min(10, Number(process.env.EXELYN_MAX_SUBAGENTS) || 10));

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
    .map((task) => {
      if (typeof task === 'string') return { prompt: task.trim() };
      if (!task || typeof task !== 'object') return null;
      return {
        prompt: String(task.task || task.prompt || '').trim(),
        model: String(task.model || '').trim(),
        schema: task.schema || task.output_schema || null,
      };
    })
    .filter((task) => task && task.prompt)
    .slice(0, MAX_TASKS);
}

function validateSchema(value, schema) {
  if (!schema || typeof schema !== 'object') return [];
  const errors = [];
  const type = schema.type;
  if (type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return ['expected object'];
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`missing required: ${key}`);
    }
    for (const [key, child] of Object.entries(schema.properties || {})) {
      if (value[key] === undefined) continue;
      for (const error of validateSchema(value[key], child)) errors.push(`${key}.${error}`);
    }
  } else if (type === 'array') {
    if (!Array.isArray(value)) return ['expected array'];
    if (schema.items) {
      value.forEach((item, index) => {
        for (const error of validateSchema(item, schema.items)) errors.push(`[${index}].${error}`);
      });
    }
  } else if (type === 'string' && typeof value !== 'string') errors.push('expected string');
  else if (type === 'number' && typeof value !== 'number') errors.push('expected number');
  else if (type === 'boolean' && typeof value !== 'boolean') errors.push('expected boolean');
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) errors.push(`expected one of: ${schema.enum.join(', ')}`);
  return errors;
}

function parseJson(text) {
  const raw = String(text || '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
}

async function runOne(task, ctx = {}) {
  const loop = require('./modern_loop');
  const base = {
    ...ctx,
    history: [],
    isSubagent: true,
    maxSteps: Math.max(1, Math.min(10, Number(ctx.maxSteps) || 5)),
    model: task.model || ctx.model,
    onEvent: (event) => ctx.onEvent && ctx.onEvent({ ...event, subagent: true }),
  };
  let result = await loop.run(task.prompt, base);
  let output = result.output || result.error || '';
  let schemaValid = null;
  let schemaErrors = [];
  if (task.schema) {
    const parsed = parseJson(output);
    schemaErrors = parsed ? validateSchema(parsed, task.schema) : ['output is not valid JSON'];
    schemaValid = schemaErrors.length === 0;
    if (!schemaValid) {
      const correction = `${task.prompt}\n\nYour previous output did not match the required JSON schema.\nSchema:\n${JSON.stringify(task.schema)}\nErrors:\n${schemaErrors.join('\n')}\nReturn only valid JSON that matches the schema.`;
      result = await loop.run(correction, base);
      output = result.output || result.error || '';
      const retried = parseJson(output);
      schemaErrors = retried ? validateSchema(retried, task.schema) : ['output is not valid JSON'];
      schemaValid = schemaErrors.length === 0;
    }
  }
  return {
    task: task.prompt,
    ok: result.success !== false && (schemaValid !== false),
    output,
    files: result.savedFiles || [],
    schema_valid: schemaValid,
    schema_errors: schemaErrors,
  };
}

async function runSequential(tasks, ctx = {}) {
  const results = [];
  for (const task of tasks) {
    results.push(await runOne(task, ctx));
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
  const results = [];
  try {
    for (let index = 0; index < list.length; index += 1) {
      git(['worktree', 'add', '-b', branches[index], worktrees[index], base], root);
    }
    if (ctx.onEvent) ctx.onEvent({ type: 'parallel_start', tasks: list.map((task) => task.prompt), branches });
    const runs = list.map((task, index) => (async () => {
      const result = await runOne(task, {
        ...ctx,
        workspace: worktrees[index],
        onEvent: (event) => ctx.onEvent && ctx.onEvent({ ...event, subagent: true, parallelTask: index + 1 }),
      });
      return { ...result, index };
    })());
    const completed = await Promise.all(runs);
    for (const item of completed) {
      const worktree = worktrees[item.index];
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
      } catch {
        try { git(['merge', '--abort'], root); } catch {}
        try {
          const patch = git(['diff', '--binary', `${base}..${branches[item.index]}`], root);
          if (patch) {
            execFileSync('git', ['-C', root, 'apply', '--3way', '-'], { input: patch, encoding: 'utf8' });
            merged.push(item.index + 1);
          }
        } catch (applyError) {
          item.error = `merge failed: ${applyError.message}`;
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
