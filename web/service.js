'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
try { require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true }); } catch {}
const SERVER = path.join(__dirname, 'server.js');
const VERSION = require(path.join(ROOT, 'package.json')).version;
const DEFAULT_PORT = 12001;
const DEFAULT_HOST = '::';
const WORKDIR = process.pkg ? process.cwd() : ROOT;
const AUTOSTART_DIR = process.pkg ? (process.env.EXELYN_HOME || os.homedir()) : ROOT;

function serverCommand() {
  if (process.pkg) return { command: process.execPath, args: [], env: { EXELYN_WEB_SERVER: '1' } };
  return { command: process.execPath, args: [SERVER], env: {} };
}
const STATE_DIR = process.env.EXELYN_STATE_DIR || path.join(ROOT, '.exelyn');
const PID_FILE = path.join(STATE_DIR, 'web.pid');
const LOG_FILE = path.join(STATE_DIR, 'web.log');
const TOKEN_FILE = process.env.EXELYN_WEB_TOKEN_FILE || path.join(__dirname, '.token');

function statePaths() {
  return { stateDir: STATE_DIR, pidFile: PID_FILE, logFile: LOG_FILE, tokenFile: TOKEN_FILE };
}

function localUrl(port = DEFAULT_PORT) {
  return `http://127.0.0.1:${Number(port) || DEFAULT_PORT}/`;
}

function readPid() {
  try {
    const pid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function writePid(pid) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(PID_FILE, `${pid}\n`, { mode: 0o600 });
}

function clearPid() {
  try { fs.unlinkSync(PID_FILE); } catch {}
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function readToken() {
  if (process.env.EXELYN_WEB_TOKEN) return process.env.EXELYN_WEB_TOKEN;
  if (process.pkg) return null;
  try { return fs.readFileSync(TOKEN_FILE, 'utf8').trim() || null; } catch { return null; }
}

async function probe(port = DEFAULT_PORT, timeoutMs = 700) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`http://127.0.0.1:${Number(port) || DEFAULT_PORT}/api/config`, {
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data && typeof data.version === 'string' ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function commandExists(command) {
  if (process.platform === 'win32') return true;
  const names = [command];
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    for (const name of names) {
      try { if (fs.existsSync(path.join(dir, name))) return true; } catch {}
    }
  }
  return false;
}

function openUrl(url) {
  if (process.env.EXELYN_NO_BROWSER === '1' || !url) return false;
  const termux = Boolean(process.env.TERMUX_VERSION) || String(process.env.PREFIX || '').includes('com.termux');
  const candidates = [];
  if (process.platform === 'win32') {
    candidates.push(['cmd', ['/c', 'start', '', url]]);
  } else if (process.platform === 'darwin') {
    candidates.push(['open', [url]]);
  } else if (termux) {
    candidates.push(['termux-open-url', [url]]);
    candidates.push(['am', ['start', '-a', 'android.intent.action.VIEW', '-d', url]]);
  } else {
    candidates.push(['xdg-open', [url]]);
    candidates.push(['gio', ['open', url]]);
    candidates.push(['sensible-browser', [url]]);
  }
  for (const [command, args] of candidates) {
    if (!commandExists(command)) continue;
    try {
      const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => {});
      child.unref();
      return true;
    } catch {}
  }
  return false;
}

function tailLog(lines = 12) {
  try {
    return fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').slice(-lines).join('\n');
  } catch {
    return '';
  }
}

function run(command, args, timeout = 10000) {
  try {
    const result = spawnSync(command, args, { encoding: 'utf8', timeout, windowsHide: true });
    return { ok: result.status === 0, status: result.status, out: `${result.stdout || ''}${result.stderr || ''}`.trim() };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function autostartFile() {
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || os.homedir(), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'EXELYN Web Workbench.vbs');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'LaunchAgents', 'dev.exelyn.web.plist');
  }
  if (process.env.TERMUX_VERSION || String(process.env.PREFIX || '').includes('com.termux')) {
    return path.join(os.homedir(), '.termux', 'boot', 'exelyn-web.sh');
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd', 'user', 'exelyn-web.service');
}

function installAutostart() {
  if (process.env.EXELYN_WEB_AUTOSTART === '0') return { ok: true, skipped: true };
  const file = autostartFile();
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const command = serverCommand();
    if (process.platform === 'win32') {
      const argLine = command.args.map((arg) => `""${arg}""`).join(' ');
      const envLines = Object.entries(command.env || {}).map(([key, value]) => `sh.Environment("PROCESS")("${key}") = "${value}"\r\n`).join('');
      const script = `Set sh = CreateObject("WScript.Shell")\r\n${envLines}sh.Run """${command.command}"" ${argLine}", 0, False\r\n`;
      fs.writeFileSync(file, script, { mode: 0o600 });
      return { ok: true, platform: 'windows', file };
    }
    if (process.platform === 'darwin') {
      const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.exelyn.web</string>
  <key>ProgramArguments</key>
  <array><string>${command.command}</string>${command.args.map((arg) => `<string>${arg}</string>`).join('')}</array>
  <key>WorkingDirectory</key><string>${AUTOSTART_DIR}</string>
  ${Object.keys(command.env || {}).length ? `<key>EnvironmentVariables</key><dict>${Object.entries(command.env).map(([key, value]) => `<key>${key}</key><string>${value}</string>`).join('')}</dict>` : ''}
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${LOG_FILE}</string>
  <key>StandardErrorPath</key><string>${LOG_FILE}</string>
</dict>
</plist>
`;
      fs.writeFileSync(file, plist);
      return { ok: true, platform: 'macos', file };
    }
    if (process.env.TERMUX_VERSION || String(process.env.PREFIX || '').includes('com.termux')) {
      const script = `#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock 2>/dev/null || true
${Object.entries(command.env || {}).map(([key, value]) => `export ${key}=${value}`).join('\n')}
exec "${command.command}" ${command.args.map((arg) => `"${arg}"`).join(' ')}
`;
      fs.writeFileSync(file, script, { mode: 0o700 });
      return { ok: true, platform: 'android', file };
    }
    const unit = `[Unit]
Description=EXELYN Web Workbench
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${AUTOSTART_DIR}
ExecStart="${command.command}" ${command.args.map((arg) => `"${arg}"`).join(' ')}
Restart=on-failure
RestartSec=5
Environment=EXELYN_WEB_AUTOSTART=0
${Object.entries(command.env || {}).map(([key, value]) => `Environment=${key}=${value}`).join('\n')}

[Install]
WantedBy=default.target
`;
    fs.writeFileSync(file, unit);
    if (commandExists('systemctl')) {
      run('systemctl', ['--user', 'daemon-reload']);
      const enabled = run('systemctl', ['--user', 'enable', 'exelyn-web']);
      const check = run('systemctl', ['--user', 'is-enabled', 'exelyn-web']);
      if (enabled.ok && /^enabled/m.test(check.out)) return { ok: true, platform: 'linux', file, systemd: true };
    }
    const desktop = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'exelyn-web.desktop');
    fs.mkdirSync(path.dirname(desktop), { recursive: true });
    const envPrefix = Object.entries(command.env || {}).map(([key, value]) => `${key}=${value}`).join(' ');
    const execLine = `${envPrefix ? `env ${envPrefix} ` : ''}"${command.command}"${command.args.map((arg) => ` "${arg}"`).join('')}`;
    fs.writeFileSync(desktop, `[Desktop Entry]
Type=Application
Name=EXELYN Web Workbench
Exec=${execLine}
Terminal=false
X-GNOME-Autostart-enabled=true
`);
    return { ok: true, platform: 'linux', file: desktop, systemd: false };
  } catch (err) {
    return { ok: false, platform: process.platform, file, error: err.message };
  }
}

function uninstallAutostart() {
  const file = autostartFile();
  const desktop = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'exelyn-web.desktop');
  if (!fs.existsSync(file) && !fs.existsSync(desktop)) return { ok: true, skipped: true, file };
  if (process.platform === 'linux' && commandExists('systemctl')) {
    run('systemctl', ['--user', 'disable', '--now', 'exelyn-web']);
  }
  try { fs.unlinkSync(file); } catch {}
  try { fs.unlinkSync(desktop); } catch {}
  return { ok: true, file };
}

async function waitForServer(port, timeoutMs = 15000, failed = () => false) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (failed()) return null;
    const state = await probe(port, 600);
    if (state) return state;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return null;
}

async function status(options = {}) {
  const port = Number(options.port || process.env.EXELYN_WEB_PORT || process.env.PORT || DEFAULT_PORT);
  const pid = readPid();
  const state = await probe(port, 500);
  return {
    running: Boolean(state),
    reachable: Boolean(state),
    pid: isAlive(pid) ? pid : null,
    port,
    url: localUrl(port),
    token: readToken(),
    version: state?.version || null,
    autostart: fs.existsSync(autostartFile()),
  };
}

async function start(options = {}) {
  const port = Number(options.port || process.env.EXELYN_WEB_PORT || process.env.PORT || DEFAULT_PORT);
  const host = options.host || process.env.WEB_HOST || DEFAULT_HOST;
  const timeoutMs = Number(options.timeoutMs) || 15000;
  const shouldOpen = options.open !== false && process.env.EXELYN_NO_BROWSER !== '1';
  const url = localUrl(port);

  let existing = await probe(port, 700);
  const autostart = options.autostart === false ? { ok: true, skipped: true } : installAutostart();
  if (existing && existing.version !== VERSION) {
    await stop();
    existing = await probe(port, 500);
  }
  if (existing) {
    if (shouldOpen) openUrl(url);
    return { ok: true, alreadyRunning: true, url, port, pid: readPid(), version: existing.version, autostart };
  }

  fs.mkdirSync(STATE_DIR, { recursive: true });
  if ((process.env.TERMUX_VERSION || String(process.env.PREFIX || '').includes('com.termux')) && commandExists('termux-wake-lock')) {
    try { spawn('termux-wake-lock', [], { detached: true, stdio: 'ignore' }).unref(); } catch {}
  }
  const token = options.token || readToken() || crypto.randomBytes(12).toString('hex');
  const command = serverCommand();
  const logFd = fs.openSync(LOG_FILE, 'a', 0o600);
  let child;
  try {
    child = spawn(command.command, command.args, {
      cwd: WORKDIR,
      detached: true,
      stdio: ['ignore', logFd, logFd],
      windowsHide: true,
      env: {
        ...process.env,
        PORT: String(port),
        EXELYN_WEB_PORT: String(port),
        WEB_HOST: host,
        EXELYN_WEB_TOKEN: token,
        EXELYN_WEB_BACKGROUND: '1',
        ...command.env,
      },
    });
  } finally {
    fs.closeSync(logFd);
  }
  if (!child || !child.pid) {
    return { ok: false, error: 'Web service could not be started.', url, port, log: tailLog() };
  }
  let spawnError = null;
  child.once('error', (err) => { spawnError = err; });
  child.unref();
  writePid(child.pid);

  const state = await waitForServer(port, timeoutMs, () => spawnError);
  if (!state) {
    try { process.kill(child.pid, 'SIGTERM'); } catch {}
    clearPid();
    return {
      ok: false,
      error: spawnError ? `Web service could not start: ${spawnError.message}` : `Web service did not become ready on port ${port}.`,
      url,
      port,
      log: tailLog(),
    };
  }

  if (shouldOpen) openUrl(url);
  return { ok: true, started: true, url, port, pid: child.pid, version: state.version, token, autostart };
}

async function ensureStarted(options = {}) {
  if (process.env.EXELYN_NO_WEB === '1') {
    return { ok: true, skipped: true, reason: 'disabled' };
  }
  const current = await status(options);
  if (current.running && current.version === VERSION) return { ...current, ok: true, alreadyRunning: true };
  return start({ ...options, open: false });
}

async function stop() {
  const pid = readPid();
  if (!isAlive(pid)) {
    clearPid();
    return { ok: true, stopped: false, reason: 'not running' };
  }
  try { process.kill(pid, 'SIGTERM'); } catch (err) {
    if (err.code !== 'ESRCH') return { ok: false, error: err.message };
  }
  for (let i = 0; i < 15; i++) {
    if (!isAlive(pid)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (isAlive(pid)) {
    try { process.kill(pid, 'SIGKILL'); } catch {}
  }
  clearPid();
  return { ok: true, stopped: true, pid };
}

module.exports = {
  start,
  ensureStarted,
  stop,
  status,
  openUrl,
  localUrl,
  probe,
  statePaths,
  readPid,
  isAlive,
  installAutostart,
  uninstallAutostart,
  autostartFile,
};
