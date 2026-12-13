'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('clean.sh preserves the development Telegram token and removes other env keys', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-clean-'));
  try {
    fs.mkdirSync(path.join(dir, 'memory'));
    fs.mkdirSync(path.join(dir, 'logs'));
    fs.mkdirSync(path.join(dir, 'skills'));
    fs.writeFileSync(path.join(dir, '.env'), [
      'TELEGRAM_BOT_TOKEN=123456789:development-token',
      'OPENROUTER_API_KEY=should-be-removed',
      'HF_CLIENT_ID=should-be-removed',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(dir, 'memory', 'state.json'), '{}');
    fs.writeFileSync(path.join(dir, 'logs', 'old.log'), 'old');
    execFileSync('bash', [path.join(__dirname, '..', 'clean.sh')], { cwd: dir, stdio: 'pipe' });
    const env = fs.readFileSync(path.join(dir, '.env'), 'utf8');
    assert.match(env, /^TELEGRAM_BOT_TOKEN=123456789:development-token$/m);
    assert.doesNotMatch(env, /OPENROUTER_API_KEY/);
    assert.doesNotMatch(env, /HF_CLIENT_ID/);
    assert.equal(fs.statSync(path.join(dir, '.env')).mode & 0o777, 0o600);
    assert.equal(fs.existsSync(path.join(dir, 'memory', 'state.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'logs', 'old.log')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
