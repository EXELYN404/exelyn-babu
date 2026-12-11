'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = process.env.EXELYN_HOME || path.join(os.homedir(), '.exelyn');
const FILE = process.env.EXELYN_PROMPTS_FILE || path.join(HOME, 'prompts.json');

function read() {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : { prompts: {} };
  } catch {
    return { prompts: {} };
  }
}

function write(data) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true, mode: 0o700 });
  fs.writeFileSync(FILE, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
}

function list() {
  const data = read();
  return Object.entries(data.prompts || {})
    .map(([name, value]) => ({ name, ...value }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

function get(name) {
  return read().prompts?.[String(name || '').toLowerCase()] || null;
}

function save(name, content, meta = {}) {
  const key = String(name || '').trim().toLowerCase();
  const value = String(content || '').trim();
  if (!key) throw new Error('Nama prompt kosong.');
  if (!value) throw new Error('Isi prompt kosong.');
  const data = read();
  data.prompts = data.prompts || {};
  data.prompts[key] = {
    content: value,
    description: meta.description || '',
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    updatedAt: new Date().toISOString(),
  };
  write(data);
  return { name: key, ...data.prompts[key] };
}

function remove(name) {
  const key = String(name || '').trim().toLowerCase();
  const data = read();
  const existed = Boolean(data.prompts?.[key]);
  if (data.prompts) delete data.prompts[key];
  write(data);
  return existed;
}

function render(name, variables = {}) {
  const prompt = get(name);
  if (!prompt) throw new Error(`Prompt "${name}" tidak ditemukan.`);
  return prompt.content.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, key) => String(variables[key] ?? `{{${key}}}`));
}

module.exports = { HOME, FILE, read, write, list, get, save, remove, render };
