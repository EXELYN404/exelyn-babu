'use strict';

// Coding-task guard adapted from Hermes Agent's coding context (MIT, Nous Research).
// The goal is simple: a coding turn is not done when a file is written. It is done
// after the changed code has been checked and the last run/test did not fail.

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const EDIT_TOOLS = new Set(['write_file', 'edit_file', 'append_file', 'prepend_file', 'write_json', 'replace_in_files']);
const CODE_FILE = /\.(?:py|pyw|js|mjs|cjs|jsx|ts|tsx|sh|bash|zsh|json|go|rs|java|kt|kts|rb|php|c|h|cpp|hpp|cs|swift|sql)$/i;
const CODE_HINT = /(?:\b(?:kode|code|script|skrip|program|source|repo|project|proyek|aplikasi|app|module|modul|fungsi|function|class|kelas|api|traceback|syntax|compile|lint|typecheck|refactor|implement|migrate|deploy)\b|\.(?:py|js|mjs|cjs|ts|tsx|jsx|sh|go|rs|java|rb|php|c|cpp|cs|swift)\b)/i;
const MUTATION = /\b(?:buat|buatkan|bikin|tulis|tuliskan|perbaiki|fix|ubah|ganti|tambah|hapus|refactor|implement|selesaikan|debug|jalankan|run|build|test|uji|install|pasang|migrate|deploy|patch|lanjut|lanjutkan|teruskan)\b/i;
const VERIFY_WORDS = /\b(?:test|uji|lint|typecheck|build|verifikasi|verify|pastikan|bersih|error|bug|fix|perbaiki|jalankan|run)\b/i;

function workspaceOf(ctx = {}) {
  return path.resolve(ctx.workspace || process.cwd());
}

function isCodeFile(file) {
  return CODE_FILE.test(String(file || ''));
}

function unique(list) {
  return [...new Set(list.filter(Boolean))];
}

function changedCodeFiles(state = {}) {
  return unique((state.savedFiles || []).filter(isCodeFile)).slice(-12);
}

function lastEditStep(state = {}) {
  const steps = state.steps || [];
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index];
    if (!step || step.status !== 'done') continue;
    if (EDIT_TOOLS.has(step.role)) return index;
    if (step.role === 'run_command' && /^File ditulis:/i.test(String(step.summary || ''))) return index;
  }
  return -1;
}

function hasVerificationAfterEdit(state = {}) {
  const editIndex = lastEditStep(state);
  if (editIndex < 0) return false;
  const steps = state.steps || [];
  const ran = steps.some((step, index) => index > editIndex
    && ['run_command', 'run_script', 'verify'].includes(step.role)
    && step.status === 'done');
  if (ran) return true;
  return (state.observations || []).some((item) => item
    && Number(item.step) > editIndex + 1
    && item.tool === 'verify'
    && /^Verifikasi lulus/i.test(String(item.result || '')));
}

function isCodingMutation(request, state = {}, ctx = {}) {
  if (ctx.codingGate === false || ctx.planOnly) return false;
  if (changedCodeFiles(state).length) return true;
  const text = [
    request,
    state.input,
    state.workingMemory && state.workingMemory.goal,
    ...(state.history || []).slice(-6).filter((item) => item && item.role === 'user').map((item) => item.content),
  ].filter(Boolean).join('\n');
  if (!text || !MUTATION.test(text) || !CODE_HINT.test(text)) return false;
  return true;
}

function commandResult(bin, args, cwd) {
  const result = spawnSync(bin, args, {
    cwd,
    encoding: 'utf8',
    timeout: 15000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', CI: '1' },
  });
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  return {
    ok: result.status === 0,
    status: result.status,
    output: output || (result.error ? result.error.message : '(tidak ada output)'),
  };
}

function commandResultAsync(bin, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', CI: '1' },
    });
    let stdout = '';
    let stderr = '';
    const append = (current, chunk) => (current.length < 8000 ? current + chunk.toString() : current);
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, 15000);
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, status: null, output: error.message });
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      const output = [stdout, stderr].filter(Boolean).join('\n').trim();
      resolve({ ok: status === 0, status, output: output || '(tidak ada output)' });
    });
  });
}

async function syntaxCheckAsync(files, ctx = {}) {
  const cwd = workspaceOf(ctx);
  for (const file of files) {
    const absolute = path.isAbsolute(file) ? file : path.join(cwd, file);
    if (!fs.existsSync(absolute)) continue;
    const ext = path.extname(absolute).toLowerCase();
    let result = null;
    let command = '';
    if (ext === '.py' || ext === '.pyw') {
      command = `${process.env.PYTHON || 'python3'} -m py_compile ${file}`;
      result = await commandResultAsync(process.env.PYTHON || 'python3', [
        '-c',
        'import sys; compile(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1], "exec")',
        absolute,
      ], cwd);
    } else if (['.js', '.mjs', '.cjs'].includes(ext)) {
      command = `node --check ${file}`;
      result = await commandResultAsync(process.execPath, ['--check', absolute], cwd);
    } else if (['.sh', '.bash', '.zsh'].includes(ext)) {
      command = `bash -n ${file}`;
      result = await commandResultAsync('bash', ['-n', absolute], cwd);
    } else if (ext === '.json') {
      command = `json parse ${file}`;
      try {
        JSON.parse(fs.readFileSync(absolute, 'utf8'));
        result = { ok: true, output: '' };
      } catch (err) {
        result = { ok: false, output: err.message };
      }
    }
    if (result && !result.ok) {
      return { ok: false, file, command, output: String(result.output || '').slice(0, 3000) };
    }
  }
  return { ok: true };
}

function syntaxCheck(files, ctx = {}) {
  const cwd = workspaceOf(ctx);
  for (const file of files) {
    const absolute = path.isAbsolute(file) ? file : path.join(cwd, file);
    if (!fs.existsSync(absolute)) continue;
    const ext = path.extname(absolute).toLowerCase();
    let result = null;
    let command = '';
    if (ext === '.py' || ext === '.pyw') {
      command = `${process.env.PYTHON || 'python3'} -m py_compile ${file}`;
      result = commandResult(process.env.PYTHON || 'python3', [
        '-c',
        'import sys; compile(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1], "exec")',
        absolute,
      ], cwd);
    } else if (['.js', '.mjs', '.cjs'].includes(ext)) {
      command = `node --check ${file}`;
      result = commandResult(process.execPath, ['--check', absolute], cwd);
    } else if (['.sh', '.bash', '.zsh'].includes(ext)) {
      command = `bash -n ${file}`;
      result = commandResult('bash', ['-n', absolute], cwd);
    } else if (ext === '.json') {
      command = `json parse ${file}`;
      try {
        JSON.parse(fs.readFileSync(absolute, 'utf8'));
        result = { ok: true, output: '' };
      } catch (err) {
        result = { ok: false, output: err.message };
      }
    }
    if (result && !result.ok) {
      return { ok: false, file, command, output: String(result.output || '').slice(0, 3000) };
    }
  }
  return { ok: true };
}

function packageManager(workspace) {
  if (fs.existsSync(path.join(workspace, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(workspace, 'yarn.lock'))) return 'yarn';
  if (fs.existsSync(path.join(workspace, 'bun.lockb')) || fs.existsSync(path.join(workspace, 'bun.lock'))) return 'bun';
  return 'npm';
}

function projectFacts(ctx = {}) {
  const workspace = workspaceOf(ctx);
  const manifests = ['package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod', 'Makefile', 'pom.xml', 'build.gradle']
    .filter((name) => fs.existsSync(path.join(workspace, name)));
  const verify = [];
  const packageFile = path.join(workspace, 'package.json');
  if (fs.existsSync(packageFile)) {
    let scripts = {};
    try {
      scripts = JSON.parse(fs.readFileSync(packageFile, 'utf8')).scripts || {};
    } catch {}
    const pm = packageManager(workspace);
    for (const name of ['test', 'lint', 'typecheck', 'check', 'build']) {
      if (!scripts[name]) continue;
      if (pm === 'npm') verify.push(name === 'test' ? 'npm test' : `npm run ${name}`);
      else if (pm === 'yarn') verify.push(`yarn ${name}`);
      else if (pm === 'pnpm') verify.push(`pnpm ${name}`);
      else verify.push(`bun run ${name}`);
    }
  }
  const pytest = fs.existsSync(path.join(workspace, 'pytest.ini'))
    || fs.existsSync(path.join(workspace, 'tox.ini'))
    || (fs.existsSync(path.join(workspace, 'pyproject.toml'))
      && /\[tool\.pytest/i.test(fs.readFileSync(path.join(workspace, 'pyproject.toml'), 'utf8')));
  if (pytest) verify.push('pytest -q');
  const makefile = path.join(workspace, 'Makefile');
  if (fs.existsSync(makefile)) {
    const text = fs.readFileSync(makefile, 'utf8');
    for (const name of ['test', 'check', 'lint']) {
      if (new RegExp(`^${name}\\s*:`, 'm').test(text)) verify.push(`make ${name}`);
    }
  }
  return { workspace, manifests, verifyCommands: unique(verify).slice(0, 6) };
}

function repairHint(result) {
  const text = String(result || '');
  const fileLine = text.match(/File ["']([^"']+)["'], line (\d+)/)
    || text.match(/([^\s:()]+\.(?:py|js|mjs|cjs|ts|tsx|jsx|sh|go|rs|java|rb|php|c|cpp|cs|swift)):(\d+)/);
  const typeMatch = text.match(/\b([A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception))\b/);
  const type = typeMatch ? typeMatch[1] : '';
  const hints = [];
  if (/['"]bytes['"] object has no attribute ['"]encode['"]/i.test(text)) {
    hints.push('Nilai itu sudah bytes; jangan panggil .encode(). Pakai langsung, atau decode() kalau butuh str.');
  }
  if (/EOFError|input\(\)|stdin/i.test(text)) {
    hints.push('Program menunggu input. Deteksi stdin non-TTY, sediakan argumen/default, atau ubah loop input agar bisa diuji.');
  }
  if (/ModuleNotFoundError|ImportError|command not found/i.test(text)) {
    hints.push('Dependency/perintah tidak ada. Cek manifest, install dependency yang benar, atau ganti import/perintah.');
  }
  if (/SyntaxError|IndentationError/i.test(text)) {
    hints.push('Perbaiki sintaks/indentasi di file dan baris yang ditunjuk, lalu jalankan ulang.');
  }
  if (/FileNotFoundError|No such file or directory/i.test(text)) {
    hints.push('Path salah atau file belum dibuat. Cek path relatif terhadap workspace dan buat file yang hilang.');
  }
  if (/timeout|timed out|ETIMEDOUT|\(timeout\/cancel\)/i.test(text)) {
    hints.push('Perintah menggantung. Jangan ulangi perintah yang sama: cek input/stdin/loop, tambahkan timeout atau argumen non-interaktif, lalu jalankan ulang setelah kode diperbaiki.');
  }
  if (!hints.length) hints.push('Baca error, ubah file/argumen yang menjadi akar masalah, lalu jalankan ulang. Jangan ulangi perintah yang sama.');
  return {
    file: fileLine ? fileLine[1] : '',
    line: fileLine ? fileLine[2] : '',
    type,
    hint: hints[0],
  };
}

function repairText(result) {
  const info = repairHint(result);
  return [
    info.file ? `Target: ${info.file}${info.line ? `:${info.line}` : ''}` : '',
    info.type ? `Error: ${info.type}` : '',
    `Perbaikan: ${info.hint}`,
  ].filter(Boolean).join('\n');
}

function codingGatePrecheck(state, ctx, request) {
  if (ctx.planOnly || ctx.codingGate === false) return { done: true, result: { ok: true } };
  if (!isCodingMutation(request, state, ctx)) return { done: true, result: { ok: true } };
  const files = changedCodeFiles(state);
  if (!files.length) {
    return {
      done: true,
      result: {
        ok: false,
        kind: 'coding',
        message: [
          'TASK CODING BELUM MENGUBAH FILE APA PUN.',
          'Jangan menjawab final dari hasil audit/read saja. Pilih file target, tulis atau edit kode sekarang, lalu jalankan verifikasi.',
          'Jangan membaca seluruh repo; cukup file yang relevan dengan task.',
        ].join('\n'),
      },
    };
  }
  if (lastEditStep(state) < 0) {
    return {
      done: true,
      result: {
        ok: false,
        kind: 'coding',
        message: `File kode sudah berubah (${files.join(', ')}) tetapi belum ada tool edit yang sukses. Tulis perubahan lewat write_file/edit_file.`,
      },
    };
  }
  if (!hasVerificationAfterEdit(state)) {
    return {
      done: true,
      result: {
        ok: false,
        kind: 'coding',
        message: [
          `KODE SUDAH DIEDIT (${files.join(', ')}) TETAPI BELUM DIVERIFIKASI.`,
          'Jalankan verifikasi sekarang: syntax check, test, atau jalankan script yang berubah. Jangan menjawab final sebelum perintah verifikasi berhasil.',
          'Jika verifikasi gagal, baca traceback, perbaiki file, lalu jalankan ulang.',
        ].join('\n'),
      },
    };
  }
  return { done: false, files };
}

function syntaxFailure(syntax) {
  return {
    ok: false,
    kind: 'coding',
    message: [
      `KODE MASIH ERROR: ${syntax.file}`,
      `Perintah: ${syntax.command}`,
      repairText(syntax.output),
      syntax.output,
      'Perbaiki sekarang, lalu jalankan verifikasi ulang. Jangan final selama file ini masih error.',
    ].join('\n'),
  };
}

function codingGate(state, ctx, request) {
  const pre = codingGatePrecheck(state, ctx, request);
  if (pre.done) return pre.result;
  const syntax = syntaxCheck(pre.files, ctx);
  if (!syntax.ok) return syntaxFailure(syntax);
  return { ok: true, files: pre.files };
}

async function codingGateAsync(state, ctx, request) {
  const pre = codingGatePrecheck(state, ctx, request);
  if (pre.done) return pre.result;
  const syntax = await syntaxCheckAsync(pre.files, ctx);
  if (!syntax.ok) return syntaxFailure(syntax);
  return { ok: true, files: pre.files };
}

function buildPromptBlock(state, ctx, request) {
  if (ctx.planOnly || !isCodingMutation(request, state, ctx)) return '';
  const files = changedCodeFiles(state);
  const facts = projectFacts(ctx);
  const verify = facts.verifyCommands.length
    ? facts.verifyCommands.join('; ')
    : 'belum terdeteksi — gunakan python3 <file>, node <file>, atau test project yang relevan';
  return [
    '## CODING CONTEXT',
    `Workspace: ${facts.workspace}`,
    `Changed code: ${files.length ? files.join(', ') : '(belum ada — tulis kode dulu, jangan audit terus)'}`,
    `Verify commands: ${verify}`,
    'Aturan coding: baca maksimal file yang relevan, lalu edit. Setelah edit wajib jalankan verifikasi. Jika error, baca traceback (file:line), perbaiki akar masalah, lalu jalankan ulang. Jangan final sebelum verifikasi lulus.',
  ].join('\n');
}

module.exports = {
  EDIT_TOOLS,
  isCodeFile,
  changedCodeFiles,
  isCodingMutation,
  lastEditStep,
  hasVerificationAfterEdit,
  syntaxCheck,
  syntaxCheckAsync,
  projectFacts,
  repairHint,
  repairText,
  codingGate,
  codingGateAsync,
  buildPromptBlock,
  VERIFY_WORDS,
};
