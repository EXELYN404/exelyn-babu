'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const loop = require('../agent/modern_loop');

test('the loop finalizes from evidence when a written deliverable is already checked', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-auto-final-'));
  let calls = 0;
  try {
    const result = await loop.runJson('tulis hasil.txt lalu verifikasi hasil.txt', {
      workspace,
      maxSteps: 14,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      callModel: async () => {
        calls += 1;
        if (calls === 1) return JSON.stringify({ action: 'write_file', args: { path: 'hasil.txt', content: 'ok\n' } });
        return JSON.stringify({ action: 'read_file', args: { path: 'hasil.txt' } });
      },
    });
    assert.equal(result.success, true);
    assert.match(result.output, /hasil\.txt/);
    assert.match(result.output, /Verifikasi/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});


test('a subagent finalizes immediately after its deliverable is verified', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-subagent-final-'));
  try {
    const result = await loop.runJson('tulis sub.txt berisi selesai', {
      workspace,
      isSubagent: true,
      maxSteps: 6,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      callModel: async () => {
        if (!fs.existsSync(path.join(workspace, 'sub.txt'))) return JSON.stringify({ action: 'write_file', args: { path: 'sub.txt', content: 'selesai\n' } });
        return JSON.stringify({ action: 'read_file', args: { path: 'sub.txt' } });
      },
    });
    assert.equal(result.success, true);
    assert.match(result.output, /sub\.txt/);
    assert.match(result.output, /Verifikasi/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('a delegated file becomes parent evidence and can be finalized', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-delegated-final-'));
  const originalRun = loop.run;
  try {
    fs.writeFileSync(path.join(workspace, 'halo.txt'), 'halo\n', 'utf8');
    loop.run = async () => ({
      success: true,
      output: 'subagent selesai',
      savedFiles: ['halo.txt'],
      steps: [{ role: 'write_file', status: 'done' }],
    });
    let calls = 0;
    const result = await loop.runJson('delegasikan pembuatan halo.txt ke subagent', {
      workspace,
      maxSteps: 6,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      tools: ['delegate_task'],
      callModel: async () => {
        calls += 1;
        return JSON.stringify({ action: 'delegate_task', args: { task: 'buat halo.txt' } });
      },
    });
    assert.equal(result.success, true);
    assert.match(result.output, /halo\.txt/);
    assert.match(result.output, /Verifikasi/);
    assert.equal(calls, 1);
  } finally {
    loop.run = originalRun;
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('auto-final closes stale todos and runs web audit for a web deliverable', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-web-final-'));
  let calls = 0;
  try {
    const result = await loop.runJson('buat landing page index.html', {
      workspace,
      isSubagent: true,
      maxSteps: 8,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      designLintGate: false,
      tools: ['skill_view', 'write_file', 'read_file', 'todo_write', 'web_audit'],
      callModel: async () => {
        calls += 1;
        if (calls === 1) return JSON.stringify({ action: 'skill_view', args: { name: 'frontend-design' } });
        if (calls === 2) {
          return JSON.stringify({
            action: 'todo_write',
            args: { todos: [{ id: 1, content: 'Buat index.html', status: 'pending' }] },
          });
        }
        if (calls === 3) {
          return JSON.stringify({
            action: 'write_file',
            args: { path: 'index.html', content: '<!doctype html><html lang="id"><head><meta name="viewport" content="width=device-width"><title>Kopi</title><style>:focus-visible{outline:2px solid #111}html,body{overflow-x:clip}</style></head><body><h1>Kopi</h1><button type="button">Beli</button></body></html>' },
          });
        }
        return JSON.stringify({ action: 'read_file', args: { path: 'index.html' } });
      },
    });
    assert.equal(result.success, true);
    assert.match(result.output, /index\.html/);
    assert.match(result.output, /web_audit/);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('auto-final does not pass a web audit with high findings', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-web-block-'));
  let calls = 0;
  try {
    const result = await loop.runJson('buat landing page index.html', {
      workspace,
      isSubagent: true,
      maxSteps: 8,
      autoApprove: true,
      fullAccess: true,
      judge: false,
      autoSkills: false,
      designLintGate: false,
      tools: ['skill_view', 'write_file', 'read_file', 'todo_write', 'web_audit'],
      callModel: async () => {
        calls += 1;
        if (calls === 1) return JSON.stringify({ action: 'skill_view', args: { name: 'frontend-design' } });
        if (calls === 2) return JSON.stringify({ action: 'write_file', args: { path: 'index.html', content: '<!doctype html><html lang="id"><body><img src="hero.png"></body></html>' } });
        return JSON.stringify({ action: 'read_file', args: { path: 'index.html' } });
      },
    });
    assert.doesNotMatch(String(result.output), /^Selesai\./);
    assert.match(String(result.output), /WEB GATE|EVIDENCE GATE|stopped the loop/i);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
