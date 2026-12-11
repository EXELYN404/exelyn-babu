#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TARGET = path.join(ROOT, 'skills', 'packs');
const SUPPORT_DIRS = new Set(['references', 'templates', 'scripts', 'assets']);
const SKIP_DIRS = new Set(['node_modules', 'docs', 'template', 'index-cache', '.git', '__pycache__']);

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72) || 'skill';
}

function parseFrontmatter(text) {
  const source = String(text || '');
  if (!source.startsWith('---')) return {};
  const end = source.indexOf('\n---', 3);
  if (end === -1) return {};
  const meta = {};
  for (const line of source.slice(3, end).split('\n')) {
    const match = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!match) continue;
    meta[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
  }
  return meta;
}

function walk(dir, visit) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name) || SUPPORT_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, visit);
    else if (entry.name === 'SKILL.md') visit(full);
  }
}

function copySupport(sourceDir, targetDir) {
  for (const name of SUPPORT_DIRS) {
    const source = path.join(sourceDir, name);
    if (!fs.existsSync(source)) continue;
    fs.cpSync(source, path.join(targetDir, name), {
      recursive: true,
      dereference: true,
      filter: (item) => !path.basename(item).startsWith('.'),
    });
  }
}

function importPack(source) {
  const root = path.resolve(source.root);
  if (!fs.existsSync(root)) throw new Error(`Sumber tidak ditemukan: ${root}`);
  const packDir = path.join(TARGET, source.pack);
  fs.mkdirSync(packDir, { recursive: true });
  const seen = new Set();
  const imported = [];
  const skipped = [];
  walk(root, (file) => {
    const rel = path.relative(root, file).split(path.sep).join('/');
    if (source.exclude.some((prefix) => rel.startsWith(prefix))) return;
    const text = fs.readFileSync(file, 'utf8');
    const meta = parseFrontmatter(text);
    const name = String(meta.name || path.basename(path.dirname(file))).trim();
    if (!name) return;
    const slug = slugify(meta.slug || name);
    if (seen.has(slug)) {
      skipped.push({ slug, source: rel });
      return;
    }
    seen.add(slug);
    const parts = path.dirname(rel).split('/').filter(Boolean);
    const category = parts.length > 1 ? slugify(parts[0]) : 'general';
    const dest = path.join(packDir, category, slug);
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'SKILL.md'), text, 'utf8');
    copySupport(path.dirname(file), dest);
    imported.push({ name, slug, category, source: rel });
  });
  fs.writeFileSync(path.join(packDir, 'PACK.json'), `${JSON.stringify({
    pack: source.pack,
    source: source.url,
    commit: source.commit,
    license: source.license,
    imported: imported.length,
    skipped: skipped.length,
    generatedAt: new Date().toISOString(),
  }, null, 2)}\n`);
  return { pack: source.pack, imported, skipped };
}

function main() {
  const sources = [
    {
      pack: 'web-anti-slop',
      root: process.env.EXELYN_SKILL_ANTI_SLOP || '/tmp/anti-slop-design/skills',
      url: 'https://github.com/wwewtech/anti-slop-design',
      commit: process.env.EXELYN_SKILL_ANTI_SLOP_COMMIT || '071fd3c',
      license: 'MIT',
      exclude: ['zzprobe-'],
    },
    {
      pack: 'web-hallmark',
      root: process.env.EXELYN_SKILL_HALLMARK || '/tmp/hallmark/skills',
      url: 'https://github.com/Nutlope/hallmark',
      commit: process.env.EXELYN_SKILL_HALLMARK_COMMIT || '04977e1',
      license: 'MIT',
      exclude: [],
    },
    {
      pack: 'web-taste',
      root: process.env.EXELYN_SKILL_TASTE || '/tmp/taste-skill/skills',
      url: 'https://github.com/Leonxlnx/taste-skill',
      commit: process.env.EXELYN_SKILL_TASTE_COMMIT || '952435f',
      license: 'MIT',
      exclude: [],
    },
    {
      pack: 'hermes',
      root: process.env.EXELYN_SKILL_HERMES || '/tmp/hermes-agent/skills',
      url: 'https://github.com/NousResearch/hermes-agent',
      commit: process.env.EXELYN_SKILL_HERMES_COMMIT || '9c2fd4d',
      license: 'MIT',
      exclude: [],
    },
    {
      pack: 'hermes-optional',
      root: process.env.EXELYN_SKILL_HERMES_OPTIONAL || '/tmp/hermes-agent/optional-skills',
      url: 'https://github.com/NousResearch/hermes-agent',
      commit: process.env.EXELYN_SKILL_HERMES_COMMIT || '9c2fd4d',
      license: 'MIT',
      exclude: ['security/godmode/'],
    },
    {
      pack: 'openhands',
      root: process.env.EXELYN_SKILL_OPENHANDS || '/tmp/oh-extensions/skills',
      url: 'https://github.com/OpenHands/extensions',
      commit: process.env.EXELYN_SKILL_OPENHANDS_COMMIT || 'c40a36f',
      license: 'MIT',
      exclude: [],
    },
    {
      pack: 'openhands-plugins',
      root: process.env.EXELYN_SKILL_OPENHANDS_PLUGINS || '/tmp/oh-extensions/plugins',
      url: 'https://github.com/OpenHands/extensions',
      commit: process.env.EXELYN_SKILL_OPENHANDS_COMMIT || 'c40a36f',
      license: 'MIT',
      exclude: [],
    },
    {
      pack: 'openhands-repo',
      root: process.env.EXELYN_SKILL_OPENHANDS_REPO || '/tmp/openhands/.agents/skills',
      url: 'https://github.com/OpenHands/OpenHands',
      commit: process.env.EXELYN_SKILL_OPENHANDS_REPO_COMMIT || '73d5cea',
      license: 'MIT',
      exclude: [],
    },
  ];
  fs.mkdirSync(TARGET, { recursive: true });
  const available = sources.filter((source) => fs.existsSync(path.resolve(source.root)));
  const missing = sources.filter((source) => !fs.existsSync(path.resolve(source.root))).map((source) => source.pack);
  const results = available.map(importPack);
  for (const item of results) console.log(`${item.pack}: imported=${item.imported.length} skipped=${item.skipped.length}`);
  if (missing.length) console.log(`skipped (missing source): ${missing.join(', ')}`);
}

main();
