'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bestOfN = require('../agent/best_of_n');

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-best-test-'));
  fs.writeFileSync(path.join(root, 'app.js'), "module.exports = 'bad';\n");
  fs.writeFileSync(path.join(root, 'check.js'), "const fs=require('fs');process.exit(fs.readFileSync('app.js','utf8').includes('good')?0:1);\n");
  return root;
}

test('best-of-n picks and applies the verified candidate', async () => {
  const root = workspace();
  const previous = process.env.EXELYN_BEST_OF_N;
  process.env.EXELYN_BEST_OF_N = '2';
  let calls = 0;
  try {
    const result = await bestOfN.run('make app good', { workspace: root, bestOfNVerify: 'node check.js' }, async (input, ctx) => {
      calls += 1;
      const value = calls === 1 ? 'bad' : 'good';
      fs.writeFileSync(path.join(ctx.workspace, 'app.js'), `module.exports = '${value}';\n`);
      return { success: true, output: value, savedFiles: ['app.js'], steps: [] };
    });
    assert.equal(result.output, 'good');
    assert.equal(result.bestOfN.attempts, 2);
    assert.equal(result.bestOfN.chosen, 2);
    assert.match(fs.readFileSync(path.join(root, 'app.js'), 'utf8'), /good/);
  } finally {
    if (previous == null) delete process.env.EXELYN_BEST_OF_N;
    else process.env.EXELYN_BEST_OF_N = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('best-of-n detects a package test command', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-best-detect-'));
  try {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node check.js' } }));
    assert.equal(bestOfN.detectVerifyCommand(root), 'npm test');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('best-of-n stays single without a verification command', async () => {
  const root = workspace();
  const previous = process.env.EXELYN_BEST_OF_N;
  process.env.EXELYN_BEST_OF_N = '3';
  let calls = 0;
  try {
    const result = await bestOfN.run('make app good', { workspace: root }, async () => {
      calls += 1;
      return { success: true, output: 'single', savedFiles: [], steps: [] };
    });
    assert.equal(result.output, 'single');
    assert.equal(calls, 1);
  } finally {
    if (previous == null) delete process.env.EXELYN_BEST_OF_N;
    else process.env.EXELYN_BEST_OF_N = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('orchestrator auto-detects a project test for best-of-n', async () => {
  const orchestrator = require('../orchestrator');
  const modernLoop = require('../agent/modern_loop');
  const originalRun = modernLoop.run;
  const originalBestOfN = process.env.EXELYN_BEST_OF_N;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-orch-best-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node check.js' } }));
  fs.writeFileSync(path.join(root, 'check.js'), "const fs=require('fs'); if(!fs.existsSync('answer.txt')) process.exit(1);\n");
  process.env.EXELYN_BEST_OF_N = '2';
  modernLoop.run = async (input, ctx) => {
    fs.writeFileSync(path.join(ctx.workspace, 'answer.txt'), 'ok');
    return { success: true, savedFiles: ['answer.txt'], createdFiles: [], steps: [] };
  };
  try {
    const result = await orchestrator.runLoop('make answer.txt', { workspace: root, autoSkills: false, autoContinue: false });
    assert.equal(result.bestOfN.attempts, 1);
    assert.equal(result.bestOfN.chosen, 1);
    assert.equal(fs.existsSync(path.join(root, 'answer.txt')), true);
  } finally {
    modernLoop.run = originalRun;
    if (originalBestOfN === undefined) delete process.env.EXELYN_BEST_OF_N;
    else process.env.EXELYN_BEST_OF_N = originalBestOfN;
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('best-of-n stops after the first verified candidate', async () => {
  const previous = process.env.EXELYN_BEST_OF_N;
  process.env.EXELYN_BEST_OF_N = '2';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-best-eager-'));
  fs.writeFileSync(path.join(root, 'check.js'), "const fs=require('fs'); if(!fs.existsSync('answer.txt')) process.exit(1);\n");
  let calls = 0;
  try {
    const result = await bestOfN.run('make answer.txt', { workspace: root, bestOfNVerify: 'node check.js' }, async (input, ctx) => {
      calls += 1;
      fs.writeFileSync(path.join(ctx.workspace, 'answer.txt'), 'ok');
      return { success: true, savedFiles: ['answer.txt'], createdFiles: [], steps: [] };
    });
    assert.equal(calls, 1);
    assert.equal(result.bestOfN.attempts, 1);
    assert.equal(result.bestOfN.configuredAttempts, 2);
  } finally {
    if (previous == null) delete process.env.EXELYN_BEST_OF_N;
    else process.env.EXELYN_BEST_OF_N = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('best-of-n applies shell-style changes even without savedFiles', async () => {
  const previous = process.env.EXELYN_BEST_OF_N;
  process.env.EXELYN_BEST_OF_N = '2';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-best-diff-'));
  fs.writeFileSync(path.join(root, 'app.js'), "module.exports = 'old';\n");
  fs.writeFileSync(path.join(root, 'check.js'), "const fs=require('fs');process.exit(fs.readFileSync('app.js','utf8').includes('new')?0:1);\n");
  try {
    const result = await bestOfN.run('change app.js', { workspace: root, bestOfNVerify: 'node check.js' }, async (input, ctx) => {
      fs.writeFileSync(path.join(ctx.workspace, 'app.js'), "module.exports = 'new';\n");
      return { success: true, savedFiles: [], createdFiles: [], steps: [] };
    });
    assert.equal(result.bestOfN.attempts, 1);
    assert.match(fs.readFileSync(path.join(root, 'app.js'), 'utf8'), /new/);
  } finally {
    if (previous == null) delete process.env.EXELYN_BEST_OF_N;
    else process.env.EXELYN_BEST_OF_N = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('best-of-n accepts an explicit attempt count from the caller', () => {
  assert.equal(bestOfN.attempts({ bestOfNAttempts: 3 }), 3);
  assert.equal(bestOfN.attempts({ bestOfNAttempts: 99 }), 4);
  assert.equal(bestOfN.attempts({ bestOfNAttempts: 0 }), 1);
});
