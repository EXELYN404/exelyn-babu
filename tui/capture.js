'use strict';

const { stripAnsi } = require('./text');

// The agent modules log progress with console.log/console.error. While a task
// runs, those writes are routed here instead of the terminal so the TUI frame
// stays intact. The renderer writes through Terminal.writeRaw, which is the
// original stdout writer captured before this patch is installed.
class Capture {
  constructor(options = {}) {
    this.maxLines = options.maxLines || 800;
    this.lines = [];
    this.total = 0;
    this.buffers = { stdout: '', stderr: '' };
    this.active = false;
    this.onLine = options.onLine || null;
    this.original = null;
  }

  start() {
    if (this.active) return this;
    this.active = true;
    this.lines = [];
    this.total = 0;
    this.buffers = { stdout: '', stderr: '' };
    this.original = {
      stdout: process.stdout.write.bind(process.stdout),
      stderr: process.stderr.write.bind(process.stderr),
    };

    const makeWriter = (stream) => {
      const self = this;
      return function patchedWrite(chunk, encoding, callback) {
        try {
          const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
          self.push(stream, text);
        } catch {}
        if (typeof encoding === 'function') encoding();
        else if (typeof callback === 'function') callback();
        return true;
      };
    };

    process.stdout.write = makeWriter('stdout');
    process.stderr.write = makeWriter('stderr');
    return this;
  }

  mark() {
    return this.total;
  }

  since(mark) {
    const kept = Math.max(0, this.total - (Number(mark) || 0));
    return this.lines.slice(Math.max(0, this.lines.length - kept));
  }

  push(stream, text) {
    const clean = stripAnsi(text).replace(/\r/g, '');
    const parts = (this.buffers[stream] + clean).split('\n');
    this.buffers[stream] = parts.pop() || '';
    for (const part of parts) this.addLine(part);
  }

  addLine(line) {
    const value = String(line || '').trimEnd();
    if (!value.trim()) return;
    this.lines.push(value);
    this.total += 1;
    if (this.lines.length > this.maxLines) this.lines.shift();
    if (this.onLine) this.onLine(value);
  }

  stop() {
    if (!this.active) return this.lines;
    if (this.buffers.stdout) this.addLine(this.buffers.stdout);
    if (this.buffers.stderr) this.addLine(this.buffers.stderr);
    this.buffers = { stdout: '', stderr: '' };
    if (this.original) {
      process.stdout.write = this.original.stdout;
      process.stderr.write = this.original.stderr;
    }
    this.active = false;
    return this.lines;
  }

  tail(limit = 120) {
    return this.lines.slice(-limit);
  }
}

module.exports = { Capture };
