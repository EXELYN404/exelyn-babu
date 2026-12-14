"use strict";

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const config = require("./config");

function paths(workspace) {
  const stateDir = config.stateDir(workspace);
  return {
    stateDir,
    pidFile: path.join(stateDir, "ambient.pid"),
    statusFile: path.join(stateDir, "status.json"),
    logFile: path.join(stateDir, "ambient.log"),
    script: path.join(__dirname, "daemon_process.js"),
  };
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function readPid(file) {
  try { return Number(String(fs.readFileSync(file, "utf8")).trim()); } catch { return 0; }
}

function readStatus(workspace) {
  try { return JSON.parse(fs.readFileSync(paths(workspace).statusFile, "utf8")); } catch { return null; }
}

function status(options = {}) {
  const workspace = path.resolve(options.workspace || process.cwd());
  const p = paths(workspace);
  const pid = readPid(p.pidFile);
  const running = alive(pid);
  const cached = readStatus(workspace);
  const snapshot = path.join(p.stateDir, "ambient_snapshot.md");
  return {
    pid: running ? pid : null,
    workspace,
    stateDir: p.stateDir,
    ...(cached || {}),
    ready: Boolean((cached && cached.ready) || fs.existsSync(snapshot)),
    active: running,
  };
}

function acquirePid(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const existing = readPid(file);
  if (existing && alive(existing)) return { ok: false, pid: existing };
  try { fs.unlinkSync(file); } catch {}
  try {
    const fd = fs.openSync(file, "wx", 0o600);
    fs.closeSync(fd);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function start(options = {}) {
  const workspace = path.resolve(options.workspace || process.cwd());
  if (!config.enabled()) return { ok: false, active: false, disabled: true };
  const p = paths(workspace);
  const lock = acquirePid(p.pidFile);
  if (!lock.ok) return { ok: true, active: true, pid: lock.pid, alreadyRunning: true, workspace };
  fs.mkdirSync(p.stateDir, { recursive: true });
  const out = fs.openSync(p.logFile, "a");
  const child = spawn(process.execPath, [p.script, "--workspace", workspace], {
    detached: true,
    stdio: ["ignore", out, out],
    env: { ...process.env, EXELYN_AMBIENT_DAEMON_CHILD: "1" },
    cwd: workspace,
  });
  fs.closeSync(out);
  fs.writeFileSync(p.pidFile, String(child.pid), { mode: 0o600 });
  child.unref();
  return { ok: true, active: true, pid: child.pid, workspace, starting: true };
}

function stop(options = {}) {
  const workspace = path.resolve(options.workspace || process.cwd());
  const p = paths(workspace);
  const pid = readPid(p.pidFile);
  if (!pid || !alive(pid)) {
    try { fs.unlinkSync(p.pidFile); } catch {}
    return { ok: true, active: false, stopped: false };
  }
  try { process.kill(pid, "SIGTERM"); } catch {}
  try { fs.unlinkSync(p.pidFile); } catch {}
  return { ok: true, active: false, stopped: true, pid };
}

function restart(options = {}) {
  stop(options);
  return start(options);
}

function statusLine(workspace) {
  const s = status({ workspace });
  if (!s.active) return "[Ambient Engine: Inactive]";
  return `[Ambient Engine: Active | Indexed ${s.files || 0} files in ${Math.round(s.lastIndexMs || 0)}ms | World Model: ${s.files ? "Up-to-date" : "Starting"}]`;
}

module.exports = { paths, alive, status, start, stop, restart, statusLine, readStatus };
