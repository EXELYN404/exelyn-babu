#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TARGET = path.join(ROOT, 'skills', 'packs');
const SUPPORT_DIRS = new Set(['references', 'templates', 'scripts', 'assets']);
const SKIP_DIRS = new Set(['node_modules', 'docs', 'template']);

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
    const target = path.join(targetDir, name);
    fs.cpSync(source, target, {
      recursive: true,
      dereference: true,
      filter: (item) => !path.basename(item).startsWith('.'),
    });
  }
}

function categoryFor(relativeDir, pack) {
  const parts = relativeDir.split(path.sep).filter(Boolean);
  const skillIndex = parts.lastIndexOf('skills');
  if (skillIndex > 0) return slugify(parts[skillIndex - 1]);
  if (parts[0] === 'skills') return 'general';
  if (parts[0] === 'plugins' && parts[1]) return slugify(parts[1]);
  if (parts.length > 1) return slugify(parts[0]);
  return slugify(pack);
}

function importPack(source) {
  const root = path.resolve(source.root);
  if (!fs.existsSync(root)) throw new Error(`Sumber tidak ditemukan: ${root}`);
  const packDir = path.join(TARGET, source.pack);
  fs.mkdirSync(packDir, { recursive: true });
  const seen = source.seen;
  const imported = [];
  const skipped = [];
  walk(root, (file) => {
    const rel = path.relative(root, file);
    const relativeDir = path.dirname(rel);
    const text = fs.readFileSync(file, 'utf8');
    const meta = parseFrontmatter(text);
    const name = String(meta.name || path.basename(relativeDir)).trim();
    if (!name) return;
    const slug = slugify(meta.slug || name);
    if (seen.has(slug)) {
      skipped.push({ slug, source: path.relative(root, file) });
      return;
    }
    seen.add(slug);
    const category = categoryFor(relativeDir, source.pack);
    const dest = path.join(packDir, category, slug);
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'SKILL.md'), text, 'utf8');
    copySupport(path.dirname(file), dest);
    imported.push({ name, slug, category, source: path.relative(root, file) });
  });
  const licenseFile = ['LICENSE', 'LICENSE.txt', 'LICENSE.md'].map((name) => path.join(root, name)).find((file) => fs.existsSync(file));
  if (licenseFile) fs.copyFileSync(licenseFile, path.join(packDir, 'LICENSE'));
  fs.writeFileSync(path.join(packDir, 'PACK.json'), JSON.stringify({
    pack: source.pack,
    source: source.url,
    commit: source.commit,
    license: source.license,
    imported: imported.length,
    skipped: skipped.length,
    generatedAt: new Date().toISOString(),
  }, null, 2) + '\n');
  return { pack: source.pack, imported, skipped };
}

function main() {
  const sources = [
    {
      pack: 'alirezarezvani',
      root: process.env.EXELYN_SKILL_ALIREZA || '/tmp/skill-src/alirezarezvani_claude-skills',
      url: 'https://github.com/alirezarezvani/claude-skills',
      commit: '40b19f3',
      license: 'MIT',
    },
    {
      pack: 'extensions',
      root: process.env.EXELYN_SKILL_EXTENSIONS || '/tmp/skill-src/extensions',
      url: 'https://github.com/EXELYN404/exelyn-skills',
      commit: 'c40a36f',
      license: 'MIT',
    },
    {
      pack: 'anthropic',
      root: process.env.EXELYN_SKILL_ANTHROPIC || '/tmp/skill-src/anthropics_skills',
      url: 'https://github.com/anthropics/skills',
      commit: 'c82f95b',
      license: 'Apache-2.0',
    },
    {
      pack: 'superpowers',
      root: process.env.EXELYN_SKILL_SUPERPOWERS || '/tmp/skill-src/obra_superpowers',
      url: 'https://github.com/obra/superpowers',
      commit: '22f0b46',
      license: 'MIT',
    },
  ];
  fs.mkdirSync(TARGET, { recursive: true });
  const seen = new Set();
  const results = sources.map((source) => importPack({ ...source, seen }));
  const total = results.reduce((sum, item) => sum + item.imported.length, 0);
  fs.writeFileSync(path.join(TARGET, 'ATTRIBUTION.md'), [
    '# Skill Pack Attribution',
    '',
    'These packs are imported from public Agent Skills repositories. Only skill instructions and optional reference/template/script/assets files are copied; upstream hooks and marketplace metadata are excluded.',
    '',
    '| Pack | Source | Commit | License | Imported |',
    '| --- | --- | --- | --- | ---: |',
    ...results.map((item) => {
      const source = sources.find((entry) => entry.pack === item.pack);
      return `| ${item.pack} | ${source.url} | \`${source.commit}\` | ${source.license} | ${item.imported.length} |`;
    }),
    '',
    `Total imported: **${total}** unique skill slugs. Duplicate slugs from later packs are skipped to avoid ambiguous routing.`,
    '',
  ].join('\n'));
  for (const item of results) console.log(`${item.pack}: imported=${item.imported.length} skipped=${item.skipped.length}`);
  console.log(`total imported=${total}`);
}

main();
