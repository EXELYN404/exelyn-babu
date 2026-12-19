'use strict';

// Coding-task guard adapted from Hermes Agent's coding context (MIT, Nous Research).
// The goal is simple: a coding turn is not done when a file is written. It is done
// after the changed code has been checked and the last run/test did not fail.

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const workspaceState = require('./workspace_state');

const EDIT_TOOLS = new Set(['write_file', 'edit_file', 'insert_file', 'append_file', 'prepend_file', 'write_json', 'replace_in_files', 'apply_patch', 'multi_edit', 'delete_file', 'move_file', 'copy_file', 'undo_edit']);
const CODE_FILE = /\.(?:py|pyw|js|mjs|cjs|jsx|ts|tsx|sh|bash|zsh|json|go|rs|java|kt|kts|rb|php|c|h|cpp|hpp|cs|swift|sql)$/i;
const CODE_HINT = /(?:\b(?:kode|code|script|skrip|program|source|repo|project|proyek|aplikasi|app|module|modul|fungsi|function|class|kelas|api|traceback|syntax|compile|lint|typecheck|refactor|implement|migrate|deploy)\b|\.(?:py|js|mjs|cjs|ts|tsx|jsx|sh|go|rs|java|rb|php|c|cpp|cs|swift)\b)/i;
const MUTATION = /\b(?:buat|buatkan|bikin|tulis|tuliskan|perbaiki|fix|ubah|ganti|tambah|hapus|refactor|implement|selesaikan|debug|jalankan|run|build|test|uji|install|pasang|migrate|deploy|patch|lanjut|lanjutkan|teruskan)\b/i;
const VERIFY_WORDS = /\b(?:test|uji|lint|typecheck|build|verifikasi|verify|pastikan|bersih|error|bug|fix|perbaiki|jalankan|run)\b/i;
const CHANGE_WORDS = /\b(?:buat|buatkan|bikin|tulis|tuliskan|perbaiki|fix|ubah|ganti|tambah|hapus|refactor|implement|patch|migrate|debug|selesaikan)\b/i;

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
    if (step.role === 'run_command' && /^File written:/i.test(String(step.summary || ''))) return index;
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
    && /^Verification passed/i.test(String(item.result || '')));
}

function isCodingMutation(request, state = {}, ctx = {}) {
  if (ctx.codingGate === false || ctx.planOnly) return false;
  if (changedCodeFiles(state).length) return true;
  if (state.taskFrame?.question || workspaceState.isQuestionRequest(request || state.input)) return false;
  const continuation = !state.workingMemory || state.workingMemory.continuation === true;
  const history = continuation
    ? (state.history || []).slice(-6).filter((item) => item && item.role === 'user').map((item) => item.content)
    : [];
  const text = [
    request,
    state.input,
    state.workingMemory && state.workingMemory.goal,
    ...history,
  ].filter(Boolean).join('\n');
  if (!text || !MUTATION.test(text) || !CODE_HINT.test(text)) return false;
  if (!CHANGE_WORDS.test(text) && /\b(?:jalankan|run|build|test|uji|install|pasang|deploy|execute)\b/i.test(text)) return false;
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
    output: output || (result.error ? result.error.message : '(no output)'),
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
      resolve({ ok: status === 0, status, output: output || '(no output)' });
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

const REQUESTED_FILE = /(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:md|markdown|txt|js|mjs|cjs|jsx|ts|tsx|json|ya?ml|py|sh|bash|zsh|toml|lock|html|css|scss|svg|png|jpe?g|gif|pdf|docx|xlsx|pptx|go|rs|java|rb|php|c|h|cpp|cs|swift|sql|env|ini|cfg|conf)\b|\b(?:LICENSE|LICENCE|README|Makefile|Dockerfile|Procfile|Gemfile|Rakefile|CHANGELOG|CONTRIBUTING|CODE_OF_CONDUCT)\b|\.gitignore\b|\.env\.example\b/g;
const CREATE_TASK = /\b(?:create|buat|buatkan|bikin|tulis|tuliskan|add|tambahkan|include|sertakan|must have|required|harus ada|wajib ada)\b/i;
const DELETE_TASK = /\b(?:delete|remove|hapus)\b/i;

function requestedFiles(input) {
  const text = String(input || '');
  if (!CREATE_TASK.test(text)) return [];
  const cleaned = text.replace(/https?:\/\/\S+/g, ' ');
  const files = [];
  for (const match of cleaned.matchAll(REQUESTED_FILE)) {
    const file = String(match[0] || '').replace(/^[`'"(]+|[`'").,;:]+$/g, '');
    if (!file || file.includes('..') || file === '.env' || file.startsWith('node_modules/')) continue;
    if (/^(?:node|next|nuxt|vue|react|express|three|d3|ember|backbone|angular|electron|chart)\.js$/i.test(file)) continue;
    const before = cleaned.slice(Math.max(0, match.index - 100), match.index);
    if (DELETE_TASK.test(before) && !CREATE_TASK.test(before)) continue;
    if (!files.includes(file)) files.push(file);
  }
  return files.slice(0, 12);
}

function missingRequestedFiles(files, ctx = {}) {
  const workspace = workspaceOf(ctx);
  const missing = [];
  for (const file of files) {
    const absolute = path.resolve(workspace, file);
    if (absolute !== workspace && !absolute.startsWith(workspace + path.sep)) continue;
    let stat = null;
    try { stat = fs.statSync(absolute); } catch {}
    if (!stat || !stat.isFile() || stat.size === 0) missing.push(file);
  }
  return missing;
}

function docsGate(input, ctx = {}) {
  const text = String(input || '');
  if (!/\bREADME(?:\.md)?\b/i.test(text)) return { ok: true };
  const substantial = /\b(?:substantial|detailed|install|installation|usage|example|examples|structure|project structure|lengkap|detail|instalasi|penggunaan|contoh|struktur)\b/i.test(text);
  if (!substantial) return { ok: true };
  const workspace = workspaceOf(ctx);
  const candidates = [path.join(workspace, 'README.md'), path.join(workspace, 'README')];
  const file = candidates.find((item) => fs.existsSync(item));
  if (!file) {
    return {
      ok: false,
      kind: 'deliverable',
      message: 'README.md IS REQUIRED BY THIS TASK BUT DOES NOT EXIST. Create it with install, usage, examples, and project structure before finishing.',
    };
  }
  const content = fs.readFileSync(file, 'utf8');
  if (content.trim().length < 400) {
    return {
      ok: false,
      kind: 'deliverable',
      message: `README IS TOO SHORT (${content.trim().length} characters). The task asks for a substantial README; write install, usage, examples, and project structure with real content.`,
    };
  }
  const headings = (content.match(/^#{1,3}\s+/gm) || []).length;
  if (headings < 2) {
    return {
      ok: false,
      kind: 'deliverable',
      message: 'README NEEDS REAL SECTIONS. Add at least two headings such as Install, Usage, Examples, or Project structure.',
    };
  }
  return { ok: true };
}

const DEPENDENCY_ONLY = /\b(?:only|hanya|tanpa|no|without)\b[^.\n]{0,80}\b(?:node\.?\s*built-?ins?|built-?ins?|dependencies|dependency|dependensi|paket eksternal|external packages?)\b/i;
const BUILTINS_ONLY = /\b(?:node\.?\s*built-?ins?|built-?ins?)\s+only\b/i;

function dependencyGate(input, ctx = {}) {
  const text = String(input || '');
  if (!DEPENDENCY_ONLY.test(text) && !BUILTINS_ONLY.test(text)) return { ok: true };
  const file = path.join(workspaceOf(ctx), 'package.json');
  if (!fs.existsSync(file)) return { ok: true };
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
    return { ok: false, kind: 'deliverable', message: 'package.json IS NOT VALID JSON. Fix it before finishing.' };
  }
  const names = Object.keys({
    ...(pkg.dependencies || {}),
    ...(pkg.devDependencies || {}),
    ...(pkg.peerDependencies || {}),
    ...(pkg.optionalDependencies || {}),
  });
  if (names.length) {
    return {
      ok: false,
      kind: 'deliverable',
      message: [
        `DEPENDENCY CONSTRAINT VIOLATED: package.json declares ${names.join(', ')}.`,
        'This task requires Node built-ins only. Remove external packages and use node:test / node:assert instead.',
      ].join('\n'),
    };
  }
  return { ok: true };
}

function deliverableGate(state = {}, ctx = {}, request = '') {
  const input = String(request || state.input || '');
  const files = requestedFiles(input);
  const missing = missingRequestedFiles(files, ctx);
  if (missing.length) {
    return {
      ok: false,
      kind: 'deliverable',
      message: [
        `REQUESTED FILE MISSING OR EMPTY: ${missing.join(', ')}.`,
        'The task explicitly asked for these files. Create each one with real content before finishing.',
        'Do not rename a requested file. If the task asks for LICENSE, the file must be LICENSE.',
      ].join('\n'),
    };
  }
  const docs = docsGate(input, ctx);
  if (!docs.ok) return docs;
  const dependency = dependencyGate(input, ctx);
  if (!dependency.ok) return dependency;
  return { ok: true };
}

function repairHint(result) {
  const text = String(result || '');
  const fileLine = text.match(/File ["']([^"']+)["'], line (\d+)/)
    || text.match(/([^\s:()]+\.(?:py|js|mjs|cjs|ts|tsx|jsx|sh|go|rs|java|rb|php|c|cpp|cs|swift)):(\d+)/);
  const typeMatch = text.match(/\b([A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception))\b/);
  const type = typeMatch ? typeMatch[1] : '';
  const hints = [];
  if (/['"]bytes['"] object has no attribute ['"]encode['"]/i.test(text)) {
    hints.push('That value is already bytes; do not call .encode(). Use it directly, or decode() when you need str.');
  }
  if (/EOFError|input\(\)|stdin/i.test(text)) {
    hints.push('The program is waiting for input. Detect non-TTY stdin, provide arguments or a default, or change the input loop so it can be tested.');
  }
  if (/ModuleNotFoundError|ImportError|command not found/i.test(text)) {
    hints.push('A dependency or command is missing. Check the manifest, install the correct dependency, or replace the import/command.');
  }
  if (/SyntaxError|IndentationError/i.test(text)) {
    hints.push('Fix the syntax or indentation at the indicated file and line, then rerun.');
  }
  if (/FileNotFoundError|No such file or directory/i.test(text)) {
    hints.push('The path is wrong or the file does not exist yet. Check the path relative to the workspace and create the missing file.');
  }
  if (/timeout|timed out|ETIMEDOUT|\(timeout\/cancel\)/i.test(text)) {
    hints.push('The command is hanging. Do not repeat it: inspect input/stdin/loops, add a timeout or non-interactive arguments, then rerun after fixing the code.');
  }
  if (!hints.length) hints.push('Read the error, change the file or arguments at the root cause, then rerun. Do not repeat the same command.');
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
    info.file ? `target: ${info.file}${info.line ? `:${info.line}` : ''}` : '',
    info.type ? `error: ${info.type}` : '',
    `Fix: ${info.hint}`,
  ].filter(Boolean).join('\n');
}

function codingGatePrecheck(state, ctx, request) {
  if (ctx.planOnly || ctx.codingGate === false) return { done: true, result: { ok: true } };
  if (!isCodingMutation(request, state, ctx)) return { done: true, result: { ok: true } };
  const files = changedCodeFiles(state);
  const editStep = lastEditStep(state);
  if (!files.length && editStep < 0) {
    return {
      done: true,
      result: {
        ok: false,
        kind: 'coding',
        message: [
          'THE CODING TASK HAS NOT CHANGED ANY FILE YET.',
          'Do not answer final from an audit or read alone. Choose the target file, write or edit the code now, then run verification.',
          'Do not read the whole repository; only read files relevant to the task.',
        ].join('\n'),
      },
    };
  }
  if (editStep < 0) {
    return {
      done: true,
      result: {
        ok: false,
        kind: 'coding',
        message: `Code files changed (${files.join(', ')}) but no edit tool has succeeded yet. Write the change with write_file/edit_file.`,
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
          `CODE WAS EDITED (${files.join(', ') || 'file removed'}) BUT NOT VERIFIED.`,
          'Run verification now: syntax check, test, or run the changed script. Do not answer final before the verification command succeeds.',
          'If verification fails, read the traceback, fix the file, then rerun.',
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
      `CODE STILL HAS AN ERROR: ${syntax.file}`,
      `command: ${syntax.command}`,
      repairText(syntax.output),
      syntax.output,
      'Fix it now, then rerun verification. Do not answer final while this file still has an error.',
    ].join('\n'),
  };
}

function codingGate(state, ctx, request) {
  const pre = codingGatePrecheck(state, ctx, request);
  if (pre.done) return pre.result;
  const syntax = syntaxCheck(pre.files, ctx);
  if (!syntax.ok) return syntaxFailure(syntax);
  const deliverable = deliverableGate(state, ctx, request);
  if (!deliverable.ok) return deliverable;
  return { ok: true, files: pre.files };
}

async function codingGateAsync(state, ctx, request) {
  const pre = codingGatePrecheck(state, ctx, request);
  if (pre.done) return pre.result;
  const syntax = await syntaxCheckAsync(pre.files, ctx);
  if (!syntax.ok) return syntaxFailure(syntax);
  const deliverable = deliverableGate(state, ctx, request);
  if (!deliverable.ok) return deliverable;
  return { ok: true, files: pre.files };
}

function buildPromptBlock(state, ctx, request) {
  if (ctx.planOnly || !isCodingMutation(request, state, ctx)) return '';
  const files = changedCodeFiles(state);
  const facts = projectFacts(ctx);
  const verify = facts.verifyCommands.length
    ? facts.verifyCommands.join('; ')
    : 'not detected — use python3 <file>, node <file>, or the relevant project test';
  return [
    '## CODING context',
    `Workspace: ${facts.workspace}`,
    `Changed code: ${files.length ? files.join(', ') : '(none yet — write code first; do not keep auditing)'}`,
    `Verify commands: ${verify}`,
    'Coding rules: read only the relevant files, then edit. After an edit, run verification. If it fails, read the traceback (file:line), fix the root cause, and rerun. Do not answer final before verification passes.',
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
  requestedFiles,
  missingRequestedFiles,
  docsGate,
  dependencyGate,
  deliverableGate,
  buildPromptBlock,
  VERIFY_WORDS,
};
