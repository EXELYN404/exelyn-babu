'use strict';

const skills = require('./skills');
const store = require('./skill_store');
const guard = require('./skills_guard');

function installed() {
  return skills.list().map((skill) => ({
    slug: skill.slug,
    name: skill.name,
    version: skill.version,
    description: skill.description,
    category: skill.category,
  }));
}

function catalog() {
  return skills.hubCatalog().map((entry) => {
    const current = skills.find(entry.id) || skills.find(entry.name);
    return {
      id: entry.id,
      name: entry.name,
      description: entry.description || '',
      tags: entry.tags || [],
      url: entry.url || entry.source || '',
      installed: Boolean(current),
      installedVersion: current?.version || null,
    };
  });
}

function search(query) {
  const needle = String(query || '').toLowerCase().trim();
  return catalog().filter((entry) => !needle || `${entry.id} ${entry.name} ${entry.description} ${(entry.tags || []).join(' ')}`.toLowerCase().includes(needle));
}

async function install(source, options = {}) {
  const before = store.snapshot(`marketplace install ${source}`);
  const result = await skills.install(source, { ...options });
  if (!result.ok && before.ok) {
    store.rollback(before.id);
    return { ...result, rolledBack: true };
  }
  return { ...result, snapshot: before.ok ? before.id : null };
}

async function update(source, options = {}) {
  const entry = skills.hubCatalog().find((item) => item.id === source || item.name === source);
  if (!entry) return { ok: false, error: `Katalog tidak ditemukan: ${source}` };
  const before = store.snapshot(`marketplace update ${source}`);
  const result = await skills.install(entry.id, { ...options });
  if (!result.ok && before.ok) {
    store.rollback(before.id);
    return { ...result, rolledBack: true };
  }
  return { ...result, snapshot: before.ok ? before.id : null };
}

function rollback(id) {
  return store.rollback(id);
}

function snapshots() {
  return store.listSnapshots();
}

function doctor() {
  const findings = [];
  for (const skill of skills.list()) {
    const scan = guard.scan(skill.content || '');
    if (scan.findings.length) findings.push({ skill: skill.slug, findings: scan.findings });
  }
  return {
    ok: findings.every((item) => item.findings.every((finding) => finding.severity !== 'critical')),
    installed: skills.list().length,
    catalog: skills.hubCatalog().length,
    findings,
  };
}

function format(result) {
  if (!result) return 'Marketplace tidak tersedia.';
  if (Array.isArray(result)) {
    return result.length
      ? result.map((item) => `${item.installed ? '[x]' : '[ ]'} ${item.id} ${item.version || item.installedVersion || ''} ${item.description || ''}`).join('\n')
      : 'Tidak ada skill yang cocok.';
  }
  if (result.findings) {
    return [
      `Installed ${result.installed} · Catalog ${result.catalog}`,
      ...result.findings.map((item) => `[!] ${item.skill}: ${item.findings.map((finding) => finding.id).join(', ')}`),
    ].join('\n');
  }
  return result.ok ? `OK · ${result.skill?.name || result.skill?.slug || result.id || ''}` : `Gagal: ${result.error || 'unknown'}`;
}

module.exports = { installed, catalog, search, install, update, rollback, snapshots, doctor, format };
