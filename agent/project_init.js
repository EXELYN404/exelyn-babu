'use strict';

const fs = require('fs');
const path = require('path');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function listTop(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith('.') && entry.name !== 'node_modules')
      .slice(0, 30)
      .map((entry) => `${entry.isDirectory() ? 'dir ' : 'file'} ${entry.name}`);
  } catch {
    return [];
  }
}

function discover(cwd = process.cwd()) {
  const root = path.resolve(cwd);
  const pkg = readJson(path.join(root, 'package.json')) || {};
  const scripts = pkg.scripts || {};
  let readme = '';
  for (const name of ['README.md', 'readme.md', 'README']) {
    try {
      readme = fs.readFileSync(path.join(root, name), 'utf8').split('\n').slice(0, 60).join('\n');
      break;
    } catch {}
  }
  const commands = Object.entries(scripts).map(([name, command]) => ({ name, command }));
  const tests = commands.filter((item) => /test|lint|typecheck|build|check/i.test(item.name));
  const packageManager = fs.existsSync(path.join(root, 'pnpm-lock.yaml'))
    ? 'pnpm'
    : fs.existsSync(path.join(root, 'yarn.lock'))
      ? 'yarn'
      : fs.existsSync(path.join(root, 'bun.lockb'))
        ? 'bun'
        : 'npm';
  const hasLock = packageManager === 'pnpm'
    ? fs.existsSync(path.join(root, 'pnpm-lock.yaml'))
    : packageManager === 'yarn'
      ? fs.existsSync(path.join(root, 'yarn.lock'))
      : packageManager === 'bun'
        ? fs.existsSync(path.join(root, 'bun.lockb'))
        : fs.existsSync(path.join(root, 'package-lock.json'));
  return { root, pkg, scripts, commands, tests, readme, tree: listTop(root), packageManager, hasLock };
}

function render(cwd = process.cwd()) {
  const info = discover(cwd);
  const name = info.pkg.name || path.basename(info.root);
  const lines = [
    '# AGENTS.md',
    '',
    `Project: **${name}**`,
    '',
    '## Setup',
    '',
    `Use ${info.packageManager}. Install dependencies from the lockfile before running checks.`,
    '',
    '```bash',
    info.packageManager === 'npm'
      ? info.hasLock ? 'npm ci' : 'npm install'
      : `${info.packageManager} install`,
    '```',
    '',
    '## Commands',
    '',
  ];
  if (info.commands.length) {
    lines.push('| Command | What it does |', '| --- | --- |');
    for (const command of info.commands.slice(0, 20)) {
      lines.push(`| \`${command.name}\` | \`${command.command}\` |`);
    }
  } else {
    lines.push('No package scripts detected. Document the real build, test, and run commands here.');
  }
  lines.push('', '## Verification', '');
  if (info.tests.length) {
    lines.push('Run these before claiming a task is complete:');
    for (const test of info.tests) lines.push(`- \`${test.command}\``);
  } else {
    lines.push('Add the smallest deterministic check for the project (tests, lint, typecheck, or a smoke run).');
  }
  lines.push('', '## Layout', '');
  if (info.tree.length) for (const entry of info.tree) lines.push(`- ${entry}`);
  else lines.push('- Document the important folders and entrypoints here.');
  lines.push(
    '',
    '## Working rules',
    '',
    '- Read the relevant files before editing; prefer small, focused changes.',
    '- Never commit secrets, `.env` files, credentials, or generated caches.',
    '- Run the verification commands above after changes.',
    '- Keep public behavior stable unless the task explicitly changes it.',
    '- Report blockers and failed checks honestly; do not claim success without evidence.',
    ''
  );
  return lines.join('\n');
}

function write(cwd = process.cwd(), options = {}) {
  const file = path.join(path.resolve(cwd), 'AGENTS.md');
  if (fs.existsSync(file) && !options.force) {
    return { ok: false, error: 'AGENTS.md already exists. Use /init --force to overwrite it.' };
  }
  const content = render(cwd);
  fs.writeFileSync(file, content);
  return { ok: true, file, content };
}

module.exports = { discover, render, write };
