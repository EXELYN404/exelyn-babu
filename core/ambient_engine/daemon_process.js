"use strict";

const fs = require("fs");
const path = require("path");
const { AmbientEngine } = require("./index");
const manager = require("./daemon_manager");
const config = require("./config");

const arg = process.argv.indexOf("--workspace");
const workspace = path.resolve(arg >= 0 ? process.argv[arg + 1] : process.cwd());
const stateDir = config.stateDir(workspace);
const pidFile = path.join(stateDir, "ambient.pid");
const statusFile = path.join(stateDir, "status.json");
let engine = null;
let stopping = false;
let heartbeat = null;

function log(message) {
  try { fs.appendFileSync(path.join(stateDir, "ambient.log"), `${new Date().toISOString()} [daemon] ${message}\n`); } catch {}
}

function writePid() {
  try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(pidFile, String(process.pid), { mode: 0o600 }); } catch {}
}

function writeStatus() {
  if (!engine) return;
  try {
    const payload = { ...engine.status(), pid: process.pid, daemon: true, updatedAt: new Date().toISOString() };
    fs.writeFileSync(statusFile, JSON.stringify(payload, null, 2));
  } catch {}
}

function boot() {
  try {
    engine = new AmbientEngine({ workspace });
    engine.init({ cold: true });
    writePid();
    writeStatus();
    heartbeat = setInterval(writeStatus, 5000);
    if (heartbeat.unref) heartbeat.unref();
    log(`started pid=${process.pid} files=${engine.status().files}`);
  } catch (error) {
    log(`boot failed: ${error.stack || error.message}`);
    setTimeout(boot, 1500);
  }
}

function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  if (heartbeat) clearInterval(heartbeat);
  if (engine) engine.close();
  try { if (manager.alive(process.pid)) fs.unlinkSync(pidFile); } catch {}
  log(`stopped (${signal})`);
  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGUSR2", () => {
  if (!engine) return;
  log("git hook trigger");
  try { engine.scan("git-hook"); writeStatus(); } catch (error) { log(`git scan failed: ${error.message}`); }
});
process.on("uncaughtException", (error) => {
  log(`uncaught: ${error.stack || error.message}`);
  if (stopping) return;
  try { if (engine) engine.close(); } catch {}
  engine = null;
  setTimeout(boot, 1000);
});
process.on("unhandledRejection", (error) => log(`unhandled: ${error && error.stack ? error.stack : error}`));

boot();
