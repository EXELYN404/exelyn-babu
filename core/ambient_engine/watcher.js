"use strict";

const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");
const config = require("./config");

class AmbientWatcher extends EventEmitter {
  constructor(root, options = {}) {
    super();
    this.root = path.resolve(root || process.cwd());
    this.debounceMs = Number(options.debounceMs) || config.debounceMs();
    this.triggerFile = path.join(config.stateDir(this.root), "git-trigger");
    this.pending = new Set();
    this.timer = null;
    this.watcher = null;
    this.triggerTimer = null;
    this.triggerMtime = 0;
    this.active = false;
  }

  start() {
    if (this.active) return this;
    this.active = true;
    try {
      this.watcher = fs.watch(this.root, { recursive: true }, (event, filename) => {
        if (!filename) return;
        const rel = config.normalizeRel(filename);
        if (!rel || config.isIgnored(rel)) return;
        this.schedule(rel, event);
      });
      this.watcher.on("error", (error) => this.emit("warning", error));
    } catch (error) {
      this.emit("warning", error);
      this.pollTimer = setInterval(() => this.emit("poll"), Math.max(1000, this.debounceMs * 4));
      if (this.pollTimer.unref) this.pollTimer.unref();
    }
    fs.mkdirSync(path.dirname(this.triggerFile), { recursive: true });
    try { this.triggerMtime = fs.statSync(this.triggerFile).mtimeMs; } catch {}
    this.triggerTimer = setInterval(() => {
      try {
        const mtime = fs.statSync(this.triggerFile).mtimeMs;
        if (mtime !== this.triggerMtime) {
          this.triggerMtime = mtime;
          this.emit("git", { file: this.triggerFile, mtime });
        }
      } catch {}
    }, 1000);
    if (this.triggerTimer.unref) this.triggerTimer.unref();
    return this;
  }

  schedule(rel, event) {
    this.pending.add(rel);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(event), this.debounceMs);
    if (this.timer.unref) this.timer.unref();
  }

  flush(reason = "change") {
    if (!this.pending.size) return;
    const paths = [...this.pending];
    this.pending.clear();
    this.timer = null;
    this.emit("change", { paths, reason, at: Date.now() });
  }

  stop() {
    this.active = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.triggerTimer) clearInterval(this.triggerTimer);
    this.triggerTimer = null;
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    if (this.watcher) {
      try { this.watcher.close(); } catch {}
      this.watcher = null;
    }
    this.pending.clear();
  }
}

module.exports = { AmbientWatcher };
