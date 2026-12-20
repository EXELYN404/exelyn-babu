'use strict';

const fs = require('fs');
const path = require('path');

const MEM_DIR = process.env.EXELYN_MEMORY_DIR
  ? path.resolve(process.env.EXELYN_MEMORY_DIR)
  : path.resolve(__dirname, '../memory');
const TEST_MODE = Boolean(process.env.NODE_TEST_CONTEXT) && process.env.EXELYN_MEMORY_TEST_WRITES !== '1';

const FILES = {
  short: path.join(MEM_DIR, 'short_term.json'),
  long: path.join(MEM_DIR, 'long_term.json'),
  skills: path.join(MEM_DIR, 'skills.json'),
  profile: path.join(MEM_DIR, 'user_profile.json'),
};

const LIMITS = { short: 15, long: 100, skills: 50 };

function readJSON(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJSON(filePath, data) {
  if (TEST_MODE) return;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error(
      `[memory] failed write ${path.basename(filePath)}:`,
      err.message
    );
  }
}

const STOPWORDS = new Set([
  'yang',
  'dan',
  'di',
  'ke',
  'dari',
  'untuk',
  'dengan',
  'adalah',
  'ini',
  'itu',
  'ada',
  'pada',
  'tidak',
  'bisa',
  'akan',
  'sudah',
  'the',
  'is',
  'are',
  'was',
  'a',
  'an',
  'of',
  'to',
  'in',
  'it',
]);

const SYNONYMS = {
  app: 'aplikasi',
  aplikasi: 'app',
  script: 'kode',
  kode: 'script',
  program: 'aplikasi',
  cari: 'search',
  search: 'cari',
  browsing: 'cari',
  hapus: 'delete',
  delete: 'hapus',
  tambah: 'add',
  add: 'tambah',
  tampil: 'show',
  show: 'tampil',
  lihat: 'show',
  error: 'bug',
  bug: 'error',
  fix: 'perbaiki',
  perbaiki: 'fix',
};

function expandSynonyms(tokens) {
  const expanded = [...tokens];
  for (const t of tokens) {
    if (SYNONYMS[t]) expanded.push(SYNONYMS[t]);
  }
  return expanded;
}

function tokenize(text) {
  const tokens = text
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  return expandSynonyms(tokens);
}

function cosineSimilarity(tokensA, tokensB) {
  const freqA = {},
    freqB = {};
  tokensA.forEach((t) => (freqA[t] = (freqA[t] || 0) + 1));
  tokensB.forEach((t) => (freqB[t] = (freqB[t] || 0) + 1));

  const allTerms = new Set([...Object.keys(freqA), ...Object.keys(freqB)]);
  let dot = 0,
    magA = 0,
    magB = 0;

  for (const term of allTerms) {
    const a = freqA[term] || 0;
    const b = freqB[term] || 0;
    dot += a * b;
    magA += a * a;
    magB += b * b;
  }

  const mag = Math.sqrt(magA) * Math.sqrt(magB);
  return mag === 0 ? 0 : dot / mag;
}

function similarity(textA, textB) {
  return cosineSimilarity(tokenize(textA), tokenize(textB));
}

function loadMemory() {
  return {
    short: readJSON(FILES.short, []),
    long: readJSON(FILES.long, []),
    skills: readJSON(FILES.skills, []),
    profile: readJSON(FILES.profile, {
      tone: 'santai',
      preferences: [],
      updatedAt: null,
    }),
  };
}

function workspaceKey(workspace) {
  return workspace ? path.resolve(String(workspace)) : '';
}

function sameWorkspace(item, key) {
  const saved = workspaceKey(item && item.workspace);
  return key ? saved === key : !saved;
}

function shortTermFor(workspace, limit = 8) {
  const key = workspaceKey(workspace);
  const items = readJSON(FILES.short, []).filter((item) => sameWorkspace(item, key));
  return items.slice(-Math.max(1, limit));
}

function saveShortTerm(input, output, workspace) {
  if (!output || output.trim().length < 5) return;
  const lower = output.toLowerCase();

  if (lower.startsWith('error:') || lower.startsWith('provider error')) return;
  if (output.includes('=== FILE:') || output.includes('✓ Done!')) return;

  const key = workspaceKey(workspace);
  const items = readJSON(FILES.short, []);
  const isDup = items.some(
    (i) => i.input?.toLowerCase() === input?.toLowerCase() && sameWorkspace(i, key)
  );
  if (isDup) {
    const idx = items.findIndex(
      (i) => i.input?.toLowerCase() === input?.toLowerCase() && sameWorkspace(i, key)
    );
    items[idx].output = output.slice(0, 300);
    items[idx].ts = Date.now();
    items[idx].workspace = key || undefined;
    writeJSON(FILES.short, items.slice(-LIMITS.short));
    return;
  }

  if (items.length >= 12) {
    const old5 = items.splice(0, 5);
    const cleanOld = old5.filter(
      (i) => i.input !== '[summary]' && sameWorkspace(i, key)
    );

    const summary = cleanOld
      .map((i) => `- ${i.input}: ${i.output?.slice(0, 80)}`)
      .join('\n');
    items.unshift({ input: '[summary]', output: summary, ts: Date.now(), workspace: key || undefined });
  }

  items.push({ input, output: output.slice(0, 300), ts: Date.now(), workspace: key || undefined });
  writeJSON(FILES.short, items.slice(-LIMITS.short));
}

function saveLongTerm(data) {
  const items = readJSON(FILES.long, []);
  const key = workspaceKey(data.workspace);
  const isDuplicate = items.some(
    (i) => similarity(i.content || '', data.content || '') > 0.85
      && (i.type !== 'task' || sameWorkspace(i, key))
  );
  if (isDuplicate) return;
  items.push({
    id: Date.now().toString(),
    type: data.type || 'general',
    content: data.content || '',
    tags: data.tags || [],
    source: data.source || 'agent',
    workspace: key || undefined,
    ts: Date.now(),
  });
  writeJSON(FILES.long, items.slice(-LIMITS.long));
  try {
    require('../agent/kernel_bridge').appendMemory({
      kind: data.type || 'general',
      payload: data.content || '',
      workspace: key || data.workspace || '',
      session_id: 'memory',
    }).catch(() => {});
  } catch {}
}

function kernelRecall(query, limit = 10) {
  return require('../agent/kernel_bridge').queryMemory(query, limit);
}

function kernelRemember(entry) {
  return require('../agent/kernel_bridge').appendMemory(entry);
}

function compact(text, max) {
  const value = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function recordTask({ input, output, status = 'done', files = [], commands = [], error = '', workspace } = {}) {
  if (TEST_MODE) return null;
  const goal = compact(input, 240);
  const result = compact(output || error, 600);
  if (!goal && !result) return null;
  const content = [
    `Task: ${goal || '(no description)'}`,
    `Status: ${status}`,
    files.length ? `File: ${Array.from(new Set(files)).slice(-8).join(', ')}` : '',
    commands.length ? `Command: ${Array.from(new Set(commands)).slice(-4).join(' | ')}` : '',
    `Result: ${result || '(no result yet)'}`,
  ].filter(Boolean).join('\n');
  saveLongTerm({ type: 'task', content, tags: ['task', status], source: 'auto', workspace });
  return content;
}

function recentTasks(limit = 8, workspace) {
  const key = workspaceKey(workspace);
  return readJSON(FILES.long, [])
    .filter((item) => item && item.type === 'task' && (!key || sameWorkspace(item, key)))
    .slice(-Math.max(1, limit))
    .reverse();
}

function deleteLongTerm(id) {
  const key = String(id || '').trim();
  if (!key) throw new Error('id is required.');
  const items = readJSON(FILES.long, []);
  const next = items.filter((item) => String(item.id) !== key);
  if (next.length === items.length) throw new Error(`Memory not found: ${key}`);
  writeJSON(FILES.long, next);
  return { ok: true, id: key, remaining: next.length };
}

function getUserProfile() {
  return readJSON(FILES.profile, {
    tone: 'santai',
    preferences: [],
    updatedAt: null,
  });
}

function saveProfile(patch) {
  const profile = getUserProfile();
  const next = { ...profile, ...(patch && typeof patch === 'object' ? patch : {}) };
  next.updatedAt = new Date().toISOString();
  writeJSON(FILES.profile, next);
  return next;
}

function updateUserProfile(input) {
  const profile = readJSON(FILES.profile, {
    tone: 'santai',
    preferences: [],
    updatedAt: null,
  });
  const lower = input.toLowerCase();
  if (['mohon', 'dengan hormat', 'saya ingin'].some((s) => lower.includes(s)))
    profile.tone = 'formal';
  if (['dong', 'deh', 'gw', 'lu', 'gak', 'ga '].some((s) => lower.includes(s)))
    profile.tone = 'santai';
  if (['langsung', 'singkat', 'simple'].some((s) => lower.includes(s)))
    profile.tone = 'langsung';
  if (lower.includes('simple') || lower.includes('singkat')) {
    if (!profile.preferences.includes('simple'))
      profile.preferences.push('simple');
  }
  if (lower.includes('detail') || lower.includes('lengkap')) {
    if (!profile.preferences.includes('detail'))
      profile.preferences.push('detail');
  }
  profile.updatedAt = new Date().toISOString();
  writeJSON(FILES.profile, profile);
  try {
    require('../agent/kernel_bridge').appendMemory({
      kind: 'profile',
      payload: JSON.stringify(profile),
      session_id: 'memory',
    }).catch(() => {});
  } catch {}
}

function saveSkill(task, result) {
  const skills = readJSON(FILES.skills, []);
  const isDuplicate = skills.some(
    (s) => similarity(s.pattern || '', task.input || '') > 0.85
  );
  if (isDuplicate) return;
  const usedRoles = result.steps?.filter((s) => s.ok).map((s) => s.role) || [];
  skills.push({
    id: Date.now().toString(),
    taskType: task.type,
    pattern: task.input?.slice(0, 200) || '',
    roles: usedRoles,
    summary: result.output?.slice(0, 300) || '',
    ts: Date.now(),
  });
  writeJSON(FILES.skills, skills.slice(-LIMITS.skills));
}

function retrieveRelevant(input, maxItems = 5, workspace) {
  const key = workspaceKey(workspace);
  const results = [];
  for (const item of readJSON(FILES.long, [])) {
    if (key && item.type === 'task' && !sameWorkspace(item, key)) continue;
    const score = similarity(input, item.content || '');
    if (score > 0.1) results.push({ score, type: 'long', data: item });
  }
  for (const skill of readJSON(FILES.skills, [])) {
    const score = similarity(input, skill.pattern + ' ' + skill.taskType || '');
    if (score > 0.1) results.push({ score, type: 'skill', data: skill });
  }
  return results
    .sort((a, b) => b.score - a.score)
    .slice(0, maxItems)
    .map((r) => ({
      type: r.type,
      content: r.type === 'skill' ? r.data.summary : r.data.content,
      tags: r.data.tags || [],
      score: r.score,
    }));
}

function findSkill(input) {
  const skills = readJSON(FILES.skills, []);
  let best = null,
    bestScore = 0;
  for (const skill of skills) {
    const score = similarity(input, skill.pattern + ' ' + skill.taskType || '');
    if (score > bestScore) {
      bestScore = score;
      best = skill;
    }
  }
  return bestScore >= 0.3 ? best : null;
}

module.exports = {
  loadMemory,
  saveShortTerm,
  shortTermFor,
  saveLongTerm,
  kernelRecall,
  kernelRemember,
  recordTask,
  recentTasks,
  deleteLongTerm,
  updateUserProfile,
  getUserProfile,
  saveProfile,
  saveSkill,
  retrieveRelevant,
  findSkill,
  similarity,
};
