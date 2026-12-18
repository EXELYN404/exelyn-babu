'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = process.env.EXELYN_EXEL_DIR
  ? path.resolve(process.env.EXELYN_EXEL_DIR)
  : path.join(ROOT, 'memory', 'exel');
const FILE = path.join(DIR, 'state.json');
const MAX_TASKS = 100;
const MAX_MESSAGES = 300;
const MAX_STEPS = 40;

function empty() {
  return { version: 1, seq: 0, tasks: [], messages: [] };
}

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return {
      version: 1,
      seq: Number(raw.seq) || 0,
      tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
      messages: Array.isArray(raw.messages) ? raw.messages : [],
    };
  } catch {
    return empty();
  }
}

function save(state) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, FILE);
}

function nextId(state, prefix) {
  state.seq = (Number(state.seq) || 0) + 1;
  return `${prefix}_${Date.now().toString(36)}${state.seq.toString(36)}`;
}

function trim(state) {
  if (state.tasks.length > MAX_TASKS) state.tasks = state.tasks.slice(-MAX_TASKS);
  if (state.messages.length > MAX_MESSAGES) state.messages = state.messages.slice(-MAX_MESSAGES);
  for (const task of state.tasks) {
    if (Array.isArray(task.steps) && task.steps.length > MAX_STEPS) task.steps = task.steps.slice(-MAX_STEPS);
  }
}

module.exports = { ROOT, DIR, FILE, MAX_TASKS, MAX_MESSAGES, MAX_STEPS, empty, load, save, nextId, trim };
