'use strict';

// Launcher for the Lyn-compiled ACP server.
//
// The binary owns stdin/stdout for the lifetime of the session, so this module
// only resolves the path, pins the workspace and the audit directory, and
// forwards the exit status. `node main.js acp --js` keeps the Node server.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function binaryPath() {
  if (process.env.EXELYN_ACP_BINARY) return path.resolve(process.env.EXELYN_ACP_BINARY);
  const suffix = process.platform === 'win32' ? '.exe' : '';
  return path.join(ROOT, 'dist', `exelyn-acp${suffix}`);
}

function available() {
  try {
    return fs.statSync(binaryPath()).isFile();
  } catch {
    return false;
  }
}

function dataDir() {
  if (process.env.EXELYN_ACP_DATA) return path.resolve(process.env.EXELYN_ACP_DATA);
  const home = process.env.HOME || process.env.USERPROFILE || process.cwd();
  return path.join(home, '.exelyn', 'acp');
}

// The launcher is the recommended command for editors: it pins EXELYN_ROOT and
// the audit directory, so a client can start it from any project folder.
function agentDescriptor() {
  return {
    command: process.execPath,
    args: [path.join(ROOT, 'main.js'), 'acp', '--lyn'],
    env: {},
  };
}

function configFor(client = 'zed') {
  const descriptor = agentDescriptor();
  if (client === 'json') return descriptor;
  return { agent_servers: { Exelyn: descriptor } };
}

function printConfig(client = 'zed', done) {
  const text = `${JSON.stringify(configFor(client), null, 2)}\n`;
  if (typeof done === 'function') {
    process.stdout.write(text, done);
    return text;
  }
  process.stdout.write(text);
  return text;
}

function serve(options = {}) {
  if (!available()) {
    const error = new Error(`ACP binary not found at ${binaryPath()}; run core_lyn/build.sh`);
    error.code = 'ACP_BINARY_MISSING';
    return Promise.reject(error);
  }
  const child = spawn(binaryPath(), options.args || [], {
    cwd: options.cwd || process.cwd(),
    stdio: 'inherit',
    env: {
      ...process.env,
      EXELYN_ROOT: ROOT,
      EXELYN_ACP_DATA: dataDir(),
      ...(options.env || {}),
    },
  });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) {
        process.kill(process.pid, signal);
        return;
      }
      resolve(code == null ? 1 : code);
    });
  });
}

module.exports = { binaryPath, available, dataDir, agentDescriptor, configFor, printConfig, serve };
