'use strict';

const fs = require('fs');
const path = require('path');
const durableMemory = require('../utils/durable_memory');
const skills = require('./skills');
const { redactSecrets } = require('../utils/redact');

const FORMAT = 'exelyn-memory-bundle';
const VERSION = 1;

function clean(text) {
  return redactSecrets(String(text || '')).trim();
}

function exportBundle(options = {}) {
  const bundle = {
    format: FORMAT,
    version: VERSION,
    createdAt: new Date().toISOString(),
    project: options.project || '',
    memory: clean(durableMemory.read('memory')),
    user: clean(durableMemory.read('user')),
    skills: [],
  };
  if (options.includeSkills !== false) {
    const selected = Array.isArray(options.skills) && options.skills.length
      ? options.skills.map((key) => skills.find(key)).filter(Boolean)
      : skills.list();
    bundle.skills = selected.map((skill) => ({
      slug: skill.slug,
      name: skill.name,
      description: skill.description,
      version: skill.version,
      tags: skill.tags || [],
      content: clean(skill.content),
    }));
  }
  return { ok: true, bundle, text: JSON.stringify(bundle, null, 2) };
}

function writeBundle(file, options = {}) {
  const exported = exportBundle(options);
  const target = path.resolve(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${exported.text}\n`, 'utf8');
  return { ok: true, file: target, bytes: Buffer.byteLength(exported.text), skills: exported.bundle.skills.length };
}

function readBundle(file) {
  const target = path.resolve(file);
  const data = JSON.parse(fs.readFileSync(target, 'utf8'));
  if (data?.format !== FORMAT || data.version !== VERSION) throw new Error('Format bundle tidak dikenal.');
  return data;
}

function inspect(file) {
  const bundle = readBundle(file);
  return {
    ok: true,
    file: path.resolve(file),
    createdAt: bundle.createdAt,
    project: bundle.project,
    memoryChars: String(bundle.memory || '').length,
    userChars: String(bundle.user || '').length,
    skills: Array.isArray(bundle.skills) ? bundle.skills.length : 0,
    skillNames: (bundle.skills || []).map((skill) => skill.slug || skill.name).slice(0, 30),
  };
}

function mergeLines(current, incoming) {
  const base = String(current || '').trim();
  const existing = new Set(base.split('\n').map((line) => line.replace(/^\s*-\s*/, '').trim().toLowerCase()).filter(Boolean));
  const additions = String(incoming || '')
    .split('\n')
    .filter((line) => line.trim().startsWith('- '))
    .filter((line) => !existing.has(line.replace(/^\s*-\s*/, '').trim().toLowerCase()));
  return additions.length ? `${base}\n${additions.join('\n')}` : base;
}

function importBundle(file, options = {}) {
  const bundle = readBundle(file);
  const apply = options.apply === true;
  const result = { ok: true, file: path.resolve(file), applied: apply, memory: false, user: false, skills: [] };
  if (!apply) return { ...result, preview: inspect(file) };
  for (const key of ['memory', 'user']) {
    const incoming = clean(bundle[key]);
    if (!incoming) continue;
    if (options.merge === false) {
      durableMemory.write(key, incoming);
    } else {
      const merged = mergeLines(durableMemory.read(key), incoming);
      durableMemory.write(key, merged);
    }
    result[key] = true;
  }
  if (options.skills !== false) {
    for (const skill of bundle.skills || []) {
      const saved = skills.save({
        name: skill.name || skill.slug,
        description: skill.description || '',
        version: skill.version || '1.0.0',
        tags: skill.tags || [],
        content: skill.content || '',
        author: 'Memory bundle',
      });
      if (saved.ok) result.skills.push(saved.skill.slug);
    }
  }
  return result;
}

function format(result) {
  if (!result) return 'Memory bundle tidak tersedia.';
  if (!result.ok) return `Bundle gagal: ${result.error || 'unknown'}`;
  if (result.preview) {
    return [
      `File     ${result.file}`,
      `Dibuat   ${result.preview.createdAt}`,
      `Project  ${result.preview.project || '-'}`,
      `Memory   ${result.preview.memoryChars} karakter`,
      `User     ${result.preview.userChars} karakter`,
      `Skills   ${result.preview.skills} (${result.preview.skillNames.join(', ') || '-'})`,
      '',
      'Preview saja. Tambahkan --apply untuk menerapkan.',
    ].join('\n');
  }
  return [
    `File     ${result.file}`,
    `Applied  ${result.applied ? 'ya' : 'tidak'}`,
    `Memory   ${result.memory ? 'diperbarui' : 'tetap'}`,
    `User     ${result.user ? 'diperbarui' : 'tetap'}`,
    `Skills   ${result.skills?.length || 0} diimpor`,
  ].join('\n');
}

module.exports = { FORMAT, VERSION, exportBundle, writeBundle, readBundle, inspect, importBundle, format, mergeLines };
