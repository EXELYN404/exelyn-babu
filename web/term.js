'use strict';

const fs = require('fs');
const { spawn } = require('child_process');

const MAX_COLS = 400;
const MAX_ROWS = 200;

// pkg cannot embed native addons, so resolve node-pty at runtime and degrade to a pipe shell.
function loadPty() {
  try {
    return eval('require')('node-pty');
  } catch {
    return null;
  }
}

function shellPath() {
  const candidates = [process.env.SHELL, '/bin/bash', '/bin/zsh', '/bin/sh'];
  for (const item of candidates) {
    if (item && fs.existsSync(item)) return item;
  }
  return process.platform === 'win32' ? 'powershell.exe' : '/bin/sh';
}

function clamp(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(num)));
}

function createPtySession(cwd, cols, rows) {
  const pty = loadPty();
  const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', EXELYN_WEB: '1' };
  // Hosted runtimes export a JSON PROMPT_COMMAND that would flood the canvas.
  for (const key of ['PROMPT_COMMAND', 'PS1', 'PS2', 'PS0']) delete env[key];
  const shell = shellPath();

  if (pty) {
    const proc = pty.spawn(shell, [], { name: 'xterm-256color', cols, rows, cwd, env });
    return {
      kind: 'pty',
      write: (data) => proc.write(data),
      resize: (nextCols, nextRows) => proc.resize(nextCols, nextRows),
      kill: () => { try { proc.kill(); } catch {} },
      onData: (cb) => proc.onData(cb),
      onExit: (cb) => proc.onExit(({ exitCode }) => cb(exitCode)),
    };
  }

  const proc = spawn(shell, ['-i'], { cwd, env, stdio: 'pipe' });
  const dataHandlers = [];
  const exitHandlers = [];
  proc.stdout.on('data', (chunk) => dataHandlers.forEach((cb) => cb(chunk.toString())));
  proc.stderr.on('data', (chunk) => dataHandlers.forEach((cb) => cb(chunk.toString())));
  proc.on('exit', (code) => exitHandlers.forEach((cb) => cb(code)));
  proc.on('error', (err) => dataHandlers.forEach((cb) => cb(`\r\n${err.message}\r\n`)));
  return {
    kind: 'pipe',
    write: (data) => {
      if (data === '\u0003') { try { proc.kill('SIGINT'); } catch {} }
      try { proc.stdin.write(data); } catch {}
    },
    resize: () => {},
    kill: () => { try { proc.kill('SIGHUP'); } catch {} },
    onData: (cb) => dataHandlers.push(cb),
    onExit: (cb) => exitHandlers.push(cb),
  };
}

function attach(server, { authorized }) {
  let WebSocketServer;
  try {
    ({ WebSocketServer } = eval('require')('ws'));
  } catch {
    return null;
  }

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== '/api/term') {
      socket.destroy();
      return;
    }
    if (!authorized(req, url)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, url));
  });

  wss.on('connection', (ws, url) => {
    const cwd = process.env.EXELYN_TERM_CWD || process.cwd();
    const cols = clamp(url.searchParams.get('cols'), 2, MAX_COLS, 100);
    const rows = clamp(url.searchParams.get('rows'), 1, MAX_ROWS, 28);
    let session;
    try {
      session = createPtySession(cwd, cols, rows);
    } catch (err) {
      ws.send(JSON.stringify({ t: 'exit', code: -1, error: err.message }));
      ws.close();
      return;
    }

    const send = (payload) => {
      if (ws.readyState === 1) ws.send(JSON.stringify(payload));
    };

    session.onData((data) => send({ t: 'd', d: data }));
    session.onExit((code) => {
      send({ t: 'exit', code });
      try { ws.close(); } catch {}
    });
    send({ t: 'ready', kind: session.kind, shell: shellPath(), cwd });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.t === 'd' && typeof msg.d === 'string') session.write(msg.d);
      if (msg.t === 'r') session.resize(clamp(msg.c, 2, MAX_COLS, cols), clamp(msg.r, 1, MAX_ROWS, rows));
      if (msg.t === 'k') session.kill();
    });

    ws.on('close', () => session.kill());
    ws.on('error', () => session.kill());
  });

  return wss;
}

module.exports = { attach, createPtySession };
