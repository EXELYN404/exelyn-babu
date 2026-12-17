'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const loop = require('../agent/modern_loop');
const tools = require('../agent/modern_tools');
const workspaceState = require('../agent/workspace_state');
const workspaceGuard = require('../agent/workspace_guard');
const intentFirewall = require('../agent/intent_firewall');

function tempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-workspace-'));
}

test('empty workspace is reported as a new project, not a failed scan', async () => {
  const dir = tempWorkspace();
  try {
    const state = workspaceState.inspect({ workspace: dir });
    assert.equal(state.empty, true);
    assert.equal(workspaceState.creationMode('buat project baru aplikasi catatan', { workspace: dir, workspaceState: state }), true);
    assert.equal(workspaceState.isNewProjectRequest('kita sedang membangun project apa?'), false);
    assert.equal(workspaceState.creationMode('kita sedang membangun project apa?', { workspace: dir, workspaceState: state }), false);

    const listed = await tools.execute('list_files', { path: '.' }, { workspace: dir });
    assert.match(listed, /Empty workspace/);
    assert.match(listed, /write_file/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('empty file read gives explicit guidance instead of an empty observation', async () => {
  const dir = tempWorkspace();
  try {
    fs.writeFileSync(path.join(dir, 'empty.js'), '');
    const result = await tools.execute('read_file', { path: 'empty.js' }, { workspace: dir });
    assert.match(result, /Empty file/);
    assert.match(result, /write_file/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('empty code file writes are rejected instead of creating a blank source file', async () => {
  const dir = tempWorkspace();
  try {
    await assert.rejects(
      tools.execute('write_file', { path: 'app.js', content: '' }, { workspace: dir, autoApprove: true }),
      /content is empty/
    );
    assert.equal(fs.existsSync(path.join(dir, 'app.js')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('new project turn cannot loop on list_files before creating files', async () => {
  const dir = tempWorkspace();
  const prompts = [];
  try {
    const result = await loop.run('buat project baru aplikasi catatan sederhana', {
      workspace: dir,
      autoApprove: true,
      codingGate: false,
      maxSteps: 4,
      callModel: async ({ prompt }) => {
        prompts.push(prompt);
        if (prompts.length === 1) return '{"action":"list_files","args":{"path":"."}}';
        if (prompts.length === 2) return '{"action":"write_file","args":{"path":"app.js","content":"console.log(1)\\n"}}';
        if (prompts.length === 3) return '{"action":"run_command","args":{"command":"node --check app.js"}}';
        return '{"action":"final","answer":"Project dibuat."}';
      },
    });

    assert.equal(result.success, true);
    assert.match(prompts[0], /WORKSPACE STATE/);
    assert.match(prompts[0], /NEW PROJECT/);
    assert.equal(result.steps[0].status, 'done');
    assert.match(result.observations[0].result, /Target is empty/);
    assert.match(result.observations[0].result, /NEXT REQUIRED ACTION/);
    assert.equal(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), 'console.log(1)\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('shell commands cannot list or change paths outside the workspace', async () => {
  const dir = tempWorkspace();
  try {
    for (const command of ['ls /', 'find / -maxdepth 2', 'cat /etc/passwd', 'cd .. && ls', 'echo x > /tmp/exelyn-outside', 'echo ok\ncd .. && ls', 'echo ok\ncat /etc/passwd', 'cd $HOME && ls', 'cd ".." && ls']) {
      await assert.rejects(
        tools.execute('run_command', { command }, { workspace: dir }),
        /outside the workspace/,
        command
      );
    }
    assert.doesNotThrow(() => workspaceGuard.assertCommand('ls .', { workspace: dir }));
    assert.doesNotThrow(() => workspaceGuard.assertCommand(`ls ${dir}/src`, { workspace: dir }));
    assert.doesNotThrow(() => workspaceGuard.assertCommand('node --check app.js', { workspace: dir }));
    assert.doesNotThrow(() => workspaceGuard.assertCommand(
      "cat > index.html << 'HTMLEOF'\n<!DOCTYPE html>\n<html><head><title>Ruang</title></head></html>\nHTMLEOF",
      { workspace: dir }
    ));
    assert.doesNotThrow(() => workspaceGuard.assertCommand(
      "cat > styles.css << 'CSSEOF'\n/* Ruang */\n:root { --bg: #f7f5f0; }\nCSSEOF",
      { workspace: dir }
    ));
    assert.doesNotThrow(() => workspaceGuard.assertCommand('echo "/* Ruang */" > styles.css', { workspace: dir }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('symlinks cannot escape the workspace for file tools', async () => {
  const dir = tempWorkspace();
  const outside = tempWorkspace();
  try {
    fs.writeFileSync(path.join(outside, 'data.txt'), 'outside-data');
    fs.symlinkSync(outside, path.join(dir, 'link'), 'dir');
    await assert.rejects(
      tools.execute('read_file', { path: 'link/data.txt' }, { workspace: dir }),
      /escapes the workspace through a symlink/
    );
    await assert.rejects(
      tools.execute('write_file', { path: 'link/new.txt', content: 'x' }, { workspace: dir, autoApprove: true }),
      /escapes the workspace through a symlink/
    );
    assert.throws(() => workspaceGuard.assertCommand('cat link/data.txt', { workspace: dir }), /outside the workspace/);
    await assert.rejects(
      tools.execute('run_command', { command: 'cat link/data.txt' }, { workspace: dir }),
      /outside the workspace/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('reviewDiff hunk selection applies the selected diff without a module/object mixup', async () => {
  const dir = tempWorkspace();
  try {
    const file = path.join(dir, 'app.js');
    fs.writeFileSync(file, 'const a = 1;\nconst b = 2;\n');
    const result = await tools.execute('write_file', {
      path: 'app.js',
      content: 'const a = 1;\nconst b = 3;\n',
    }, {
      workspace: dir,
      autoApprove: true,
      reviewDiff: async () => ({ approved: true, hunks: [0] }),
    });
    assert.match(result, /File written/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'const a = 1;\nconst b = 3;\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('new project request creates a fresh target instead of matching existing files', async () => {
  const dir = tempWorkspace();
  try {
    fs.mkdirSync(path.join(dir, 'old-project'));
    fs.writeFileSync(path.join(dir, 'old-project', 'README.md'), 'project lama\n');

    const result = await loop.run('buat project baru bernama Notes App', {
      workspace: dir,
      autoApprove: true,
      judge: false,
      codingGate: false,
      webGate: false,
      autoSkills: false,
      maxSteps: 12,
      callModel: (() => {
        const replies = [
          '{"action":"read_file","args":{"path":"old-project/README.md"}}',
          '{"action":"final","answer":"Project sudah selesai."}',
          '{"action":"write_file","args":{"path":"notes-app/package.json","content":"{\\"name\\":\\"notes-app\\"}\\n"}}',
          '{"action":"write_file","args":{"path":"notes-app/index.js","content":"console.log(\\"notes\\")\\n"}}',
          '{"action":"run_command","args":{"command":"node --check index.js"}}',
          '{"action":"final","answer":"Notes App dibuat dan diverifikasi."}',
        ];
        let index = 0;
        return () => replies[Math.min(index++, replies.length - 1)];
      })(),
    });

    assert.equal(result.success, true);
    assert.equal(result.blocked, undefined);
    assert.equal(result.steps[0].status, 'failed');
    assert.match(result.observations[0].result, /New project mode/);
    assert.ok(result.observations.some((item) => item.tool === 'contract_gate'));
    assert.match(fs.readFileSync(path.join(dir, 'notes-app', 'index.js'), 'utf8'), /notes/);
    assert.equal(fs.readFileSync(path.join(dir, 'old-project', 'README.md'), 'utf8'), 'project lama\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('bulk replace cannot mutate files outside the new-project target', async () => {
  const dir = tempWorkspace();
  const target = path.join(dir, 'notes');
  try {
    fs.writeFileSync(path.join(dir, 'old.js'), 'const value = "old";\n');
    fs.mkdirSync(target, { recursive: true });
    await assert.rejects(
      tools.execute('replace_in_files', { query: 'old', replacement: 'new', path: '.' }, {
        workspace: dir,
        creationMode: true,
        creationTarget: target,
        autoApprove: true,
      }),
      /NEW PROJECT target/
    );
    assert.match(fs.readFileSync(path.join(dir, 'old.js'), 'utf8'), /old/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('file mutations cannot touch files outside the new-project target', async () => {
  const dir = tempWorkspace();
  const target = path.join(dir, 'notes');
  try {
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(dir, 'old.js'), 'old\n');
    fs.mkdirSync(path.join(dir, 'old-dir'));
    const ctx = { workspace: dir, creationMode: true, creationTarget: target, autoApprove: true };
    await assert.rejects(tools.execute('delete_file', { path: 'old.js' }, ctx), /NEW PROJECT target/);
    await assert.rejects(tools.execute('move_file', { from: 'old.js', to: 'notes/old.js' }, ctx), /NEW PROJECT target/);
    await assert.rejects(tools.execute('remove_dir', { path: 'old-dir', recursive: true }, ctx), /NEW PROJECT target/);
    assert.equal(fs.existsSync(path.join(dir, 'old.js')), true);
    assert.equal(fs.existsSync(path.join(dir, 'old-dir')), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('explicit target folder is used for a new project request', () => {
  const dir = tempWorkspace();
  try {
    const prompt = 'Bangun aplikasi manajemen proyek tim dari nol di folder sandbox/project-board.';
    const state = workspaceState.inspect({ workspace: dir });
    assert.equal(workspaceState.isNewProjectRequest(prompt), true);
    assert.equal(workspaceState.isNewProjectRequest('Buatkan saya aplikasi web fullstack di sandbox/project-board'), true);
    assert.equal(workspaceState.creationMode(prompt, { workspace: dir, workspaceState: state }), true);
    assert.equal(
      workspaceState.creationTarget(prompt, { workspace: dir, workspaceState: state }),
      path.join(dir, 'sandbox', 'project-board')
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('intent firewall ignores route-like fragments and keeps real paths', () => {
  const paths = intentFirewall.extractPaths(
    'Bangun aplikasi di folder sandbox/project-board. Auth register/login/logout, role admin/member.'
  );
  assert.deepEqual(paths, ['sandbox/project-board']);
});

test('new project target can be listed once before the first write', async () => {
  const dir = tempWorkspace();
  const target = path.join(dir, 'sandbox', 'project-board');
  try {
    const result = await tools.execute('list_files', { path: 'sandbox/project-board' }, {
      workspace: dir,
      creationMode: true,
      creationTarget: target,
    });
    assert.match(result, /Target is empty/);
    assert.match(result, /NEXT REQUIRED ACTION/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('new project turn writes to an explicit target without guard conflicts', async () => {
  const dir = tempWorkspace();
  const replies = [
    '{"action":"list_files","args":{"path":"sandbox/project-board"}}',
    '{"action":"write_file","args":{"path":"sandbox/project-board/package.json","content":"{\\"name\\":\\"project-board\\"}\\n"}}',
    '{"action":"write_file","args":{"path":"sandbox/project-board/index.js","content":"console.log(\\"ok\\")\\n"}}',
    '{"action":"run_command","args":{"command":"node --check index.js"}}',
    '{"action":"final","answer":"Project dibuat dan diverifikasi."}',
  ];
  let index = 0;
  try {
    const result = await loop.run(
      'Bangun aplikasi manajemen proyek tim dari nol di folder sandbox/project-board. Auth register/login/logout, role admin/member.',
      {
        workspace: dir,
        autoApprove: true,
        judge: false,
        codingGate: false,
        webGate: false,
        autoSkills: false,
        maxSteps: 12,
        callModel: async () => replies[Math.min(index++, replies.length - 1)],
      }
    );

    assert.equal(result.success, true);
    assert.equal(result.blocked, undefined);
    assert.match(result.observations[0].result, /Target is empty/);
    assert.match(fs.readFileSync(path.join(dir, 'sandbox', 'project-board', 'index.js'), 'utf8'), /ok/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('viewport lists are not treated as project paths', () => {
  const dir = tempWorkspace();
  try {
    const prompt = 'Buat website SaaS Axo AI. Tampilkan antarmuka query di hero. Verifikasi di 390/768/1440.';
    const state = workspaceState.inspect({ workspace: dir });
    assert.equal(workspaceState.isNewProjectRequest(prompt), true);
    assert.equal(
      workspaceState.creationTarget(prompt, { workspace: dir, workspaceState: state }),
      dir,
    );
    assert.equal(workspaceState.viewportList('390/768/1440'), true);
    assert.equal(workspaceState.viewportList('sandbox/project-board'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('guard allows arithmetic slashes but still blocks root escapes', () => {
  const dir = tempWorkspace();
  const allows = [
    'node -e "const m = 60 / 26; console.log(m)"',
    `cd ${dir} && node -e "const r = a / b / c"`,
    'grep -n "src/agent" README.md',
  ];
  for (const command of allows) {
    assert.doesNotThrow(() => workspaceGuard.assertCommand(command, { workspace: dir }), command);
  }
  const blocks = ['cd /', 'cd ..', 'cat /etc/passwd', 'node /tmp/escape.js'];
  for (const command of blocks) {
    assert.throws(() => workspaceGuard.assertCommand(command, { workspace: dir }), command);
  }
});
