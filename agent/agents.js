'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, '.exelyn', 'agents');
const EXTRA_DIRS = new Set();

function registerDir(dir) {
  if (!dir) return false;
  EXTRA_DIRS.add(path.resolve(String(dir)));
  return true;
}

function unregisterDir(dir) {
  return EXTRA_DIRS.delete(path.resolve(String(dir)));
}

function parse(text, file) {
  const raw = String(text || '').replace(/\r\n/g, '\n');
  let meta = {};
  let body = raw;
  if (raw.startsWith('---\n')) {
    const end = raw.indexOf('\n---', 4);
    if (end >= 0) {
      const front = raw.slice(4, end).split('\n');
      body = raw.slice(end + 4).replace(/^\n+/, '');
      for (const line of front) {
        const match = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
        if (!match) continue;
        let value = match[2].trim();
        if (value.startsWith('[') && value.endsWith(']')) {
          value = value.slice(1, -1).split(',').map((item) => item.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
        } else {
          value = value.replace(/^['"]|['"]$/g, '');
        }
        meta[match[1].toLowerCase()] = value;
      }
    }
  }
  const name = String(meta.name || path.basename(file, '.md')).replace(/[^\w.-]/g, '');
  return {
    name,
    description: String(meta.description || ''),
    model: String(meta.model || ''),
    tools: Array.isArray(meta.tools) ? meta.tools : (meta.tools ? String(meta.tools).split(',').map((item) => item.trim()).filter(Boolean) : null),
    skills: Array.isArray(meta.skills) ? meta.skills : (meta.skills ? String(meta.skills).split(',').map((item) => item.trim()).filter(Boolean) : []),
    maxSteps: Number(meta.max_steps || meta.maxSteps) || 0,
    approval: String(meta.approval || 'inherit'),
    body: body.trim(),
    file,
  };
}

function dirs(ctx = {}) {
  const list = [];
  if (ctx.agentsDir) list.push(ctx.agentsDir);
  list.push(path.join(ROOT, '.exelyn', 'agents'));
  list.push(path.join(ROOT, '.agents', 'agents'));
  list.push(path.join(process.env.HOME || ROOT, '.config', 'exelyn', 'agents'));
  list.push(path.join(process.env.HOME || ROOT, '.agents', 'agents'));
  for (const dir of EXTRA_DIRS) list.push(dir);
  return Array.from(new Set(list));
}

function list(ctx = {}) {
  const found = [];
  const seen = new Set();
  for (const dir of dirs(ctx)) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.md')) continue;
      const file = path.join(dir, name);
      try {
        const agent = parse(fs.readFileSync(file, 'utf8'), file);
        if (seen.has(agent.name)) continue;
        seen.add(agent.name);
        found.push(agent);
      } catch {}
    }
  }
  return found;
}

function get(name, ctx = {}) {
  const key = String(name || '').replace(/^@/, '').trim();
  return list(ctx).find((agent) => agent.name === key) || null;
}

function format(agent) {
  if (!agent) return 'Agent tidak ditemukan.';
  return [
    `@${agent.name}${agent.description ? ` · ${agent.description}` : ''}`,
    agent.model ? `model: ${agent.model}` : '',
    agent.tools?.length ? `tools: ${agent.tools.join(', ')}` : '',
    agent.skills?.length ? `skills: ${agent.skills.join(', ')}` : '',
    agent.maxSteps ? `max_steps: ${agent.maxSteps}` : '',
    agent.approval !== 'inherit' ? `approval: ${agent.approval}` : '',
    '',
    agent.body,
  ].filter(Boolean).join('\n');
}

module.exports = { DIR, parse, list, get, format, registerDir, unregisterDir };
