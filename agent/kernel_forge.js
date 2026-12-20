'use strict';

// End-to-end Lyn tool forging through the Exelyn Kernel.
// The kernel stages source + a job record; this module compiles it with the
// local `lyn` toolchain, hashes the binary, and reports the result back.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { spawnSync } = require('child_process');
const kernel = require('./kernel_bridge');

function lynBin() {
  return process.env.LYN_BIN || 'lyn';
}

function toolEnv() {
  const local = path.join(os.homedir(), '.local', 'bin');
  const parts = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  if (!parts.includes(local)) parts.unshift(local);
  return { ...process.env, PATH: parts.join(path.delimiter) };
}

function runLyn(args, timeoutMs) {
  const result = spawnSync(lynBin(), args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    env: toolEnv(),
    maxBuffer: 8 * 1024 * 1024,
  });
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
  return {
    ok: result.status === 0 && !result.error,
    status: result.status,
    output,
    error: result.error ? result.error.message : '',
  };
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function forge(name, source, options = {}) {
  if (!kernel.isEnabled()) return { ok: false, error: 'kernel is not running' };
  const staged = await kernel.forgeStage(name, source);
  if (!staged || staged.ok !== true) {
    return { ok: false, stage: staged, error: (staged && (staged.error || staged.reason)) || 'stage failed' };
  }
  const jobId = staged.job_id;
  const sourcePath = staged.source_path;
  const binDir = path.join(path.dirname(path.dirname(sourcePath)), 'bin');
  const binaryPath = path.join(binDir, name);
  const wasmPath = `${binaryPath}.wasm`;

  const verify = runLyn(['verify', sourcePath, '--ai-json'], Number(options.verifyTimeoutMs || 60000));
  if (!verify.ok) {
    const done = await kernel.forgeComplete({
      job_id: jobId,
      verified: false,
      diagnostics: verify.output.slice(-4000),
      binary_path: '',
      binary_hash: '',
      binary_size: 0,
    });
    return { ok: false, stage: staged, job_id: jobId, verified: false, diagnostics: verify.output, complete: done };
  }

  try { fs.mkdirSync(binDir, { recursive: true }); } catch {}
  const build = runLyn(['build', sourcePath, '-o', binaryPath], Number(options.buildTimeoutMs || 120000));
  if (!build.ok) {
    const done = await kernel.forgeComplete({
      job_id: jobId,
      verified: false,
      diagnostics: build.output.slice(-4000),
      binary_path: '',
      binary_hash: '',
      binary_size: 0,
    });
    return { ok: false, stage: staged, job_id: jobId, verified: false, diagnostics: build.output, complete: done };
  }

  let wasmHash = '';
  let wasmSize = 0;
  if (options.wasm === true) {
    const wasmBuild = runLyn(['build', sourcePath, '-o', wasmPath, '--target', 'wasm32-wasi'], Number(options.wasmTimeoutMs || 180000));
    if (!wasmBuild.ok || !fs.existsSync(wasmPath)) {
      const done = await kernel.forgeComplete({
        job_id: jobId,
        verified: false,
        diagnostics: (wasmBuild.output || 'wasm build produced no artifact').slice(-4000),
        binary_path: '',
        binary_hash: '',
        binary_size: 0,
        wasm_path: '',
        wasm_hash: '',
        wasm_size: 0,
      });
      return { ok: false, stage: staged, job_id: jobId, verified: false, diagnostics: wasmBuild.output, complete: done };
    }
    wasmHash = sha256File(wasmPath);
    wasmSize = fs.statSync(wasmPath).size;
  }

  const hash = sha256File(binaryPath);
  const size = fs.statSync(binaryPath).size;
  const complete = await kernel.forgeComplete({
    job_id: jobId,
    verified: true,
    diagnostics: options.wasm === true ? 'verified; native and wasm built' : 'verified and built',
    binary_path: binaryPath,
    binary_hash: hash,
    binary_size: size,
    wasm_path: wasmHash ? wasmPath : '',
    wasm_hash: wasmHash,
    wasm_size: wasmSize,
  });
  return {
    ok: Boolean(complete && complete.state === 'verified'),
    stage: staged,
    job_id: jobId,
    verified: true,
    binary_path: binaryPath,
    binary_hash: hash,
    binary_size: size,
    wasm_path: wasmHash ? wasmPath : '',
    wasm_hash: wasmHash,
    wasm_size: wasmSize,
    complete,
  };
}

function runWasm(file, args = [], timeoutMs = 30000) {
  const script = path.join(os.tmpdir(), `exelyn-wasm-${process.pid}-${Date.now()}.js`);
  fs.writeFileSync(script, [
    "const {WASI}=require('wasi');",
    "const fs=require('fs');",
    "const wasi=new WASI({version:'preview1',args:['lyn',...process.argv.slice(3)],env:process.env,preopens:{'/':'/'}});",
    "const bytes=fs.readFileSync(process.argv[2]);",
    "const inst=new WebAssembly.Instance(new WebAssembly.Module(bytes),{wasi_snapshot_preview1:wasi.wasiImport});",
    "process.exitCode=wasi.start(inst)||0;",
  ].join('\n'));
  try {
    const result = spawnSync(process.execPath, ['--no-warnings', script, file, ...args], {
      encoding: 'utf8',
      timeout: timeoutMs,
      env: toolEnv(),
      maxBuffer: 8 * 1024 * 1024,
    });
    return {
      ok: result.status === 0 && !result.error,
      status: result.status,
      output: `${result.stdout || ''}${result.stderr || ''}`.trim(),
      error: result.error ? result.error.message : '',
    };
  } finally {
    try { fs.unlinkSync(script); } catch {}
  }
}

module.exports = { forge, lynBin, runLyn, runWasm, sha256File };
