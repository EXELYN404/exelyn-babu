'use strict';

const fs = require('fs');
const path = require('path');
const { truncateAnsi } = require('./text');

// Thin ANSI terminal layer. It owns the alternate screen, raw mode and the
// single write path used by the renderer. Everything else in the TUI writes
// through this class so console output from the agent can be captured without
// corrupting the frame.
function mouseTrackingDefault() {
  if (process.env.EXELYN_MOUSE === '0') return false;
  if (process.env.EXELYN_MOUSE === '1') return true;
  if (process.env.TERMUX_VERSION) return false;
  if (String(process.env.PREFIX || '').includes('com.termux')) return false;
  if (process.platform === 'android') return false;
  return true;
}

class Terminal {
  constructor(options = {}) {
    this.stdin = options.stdin || process.stdin;
    this.stdout = options.stdout || process.stdout;
    this.stderr = options.stderr || process.stderr;
    this.writeRaw = this.stdout.write.bind(this.stdout);
    this.isTTY = Boolean(this.stdout.isTTY && this.stdin.isTTY);
    this.active = false;
    this.suspended = false;
    this.mouse = options.mouse !== undefined ? Boolean(options.mouse) : mouseTrackingDefault();
    this._dataHandler = null;
    this._resizeHandler = null;
    this._exitHandler = null;
    this.cols = this.stdout.columns || 80;
    this.rows = this.stdout.rows || 24;
    this._lastLines = [];
    this._lastSize = '';
    this._cursorVisible = false;
    this._cursorKey = '';
  }

  size() {
    this.cols = this.stdout.columns || this.cols || 80;
    this.rows = this.stdout.rows || this.rows || 24;
    return { cols: Math.max(20, this.cols), rows: Math.max(10, this.rows) };
  }

  write(data) {
    if (!data) return;
    this.writeRaw(data);
  }

  onData(handler) {
    this._dataHandler = handler;
  }

  onResize(handler) {
    this._resizeHandler = handler;
  }

  onExit(handler) {
    this._exitHandler = handler;
  }

  enter() {
    if (!this.isTTY) return false;
    if (this.active) return true;
    this.active = true;
    this.suspended = false;
    this.write('\u001b[?1049h');
    this.write('\u001b[?25l');
    this.write('\u001b[?2004h');
    this.write('\u001b[?1000l');
    this.write('\u001b[?1006l');
    if (this.mouse) {
      this.write('\u001b[?1000h');
      this.write('\u001b[?1006h');
    }
    this.write('\u001b[?7l');
    this.write('\u001b[2J\u001b[H');
    this.resetPaint();

    this.debug = process.env.EXELYN_TUI_DEBUG === '1';
    this.rawMode = false;
    try {
      this.stdin.setRawMode(true);
      this.rawMode = true;
    } catch {}
    this.stdin.setEncoding('utf8');

    this._boundData = (chunk) => {
      this.log('data', `len=${String(chunk).length}`);
      if (this._dataHandler) this._dataHandler(chunk);
    };
    this._boundResize = () => {
      if (this._resizeHandler) this._resizeHandler(this.size());
    };
    this.stdin.on('data', this._boundData);
    process.on('SIGWINCH', this._boundResize);
    if (this.stdout === process.stdout) {
      this._exitRestore = () => {
        if (this.active) this.restore();
      };
      process.once('exit', this._exitRestore);
    }
    this.stdin.resume();
    this.log('enter', `raw=${this.rawMode} size=${this.cols}x${this.rows}`);
    return true;
  }

  restore() {
    const clear = this.active ? '\u001b[2J\u001b[H' : '';
    const sequence = `${clear}\u001b[?2004l\u001b[?1000l\u001b[?1006l\u001b[?7h\u001b[?25h\u001b[?1049l`;
    try {
      this.stdin.setRawMode(false);
    } catch {}
    try {
      if (this.stdout === process.stdout && typeof this.stdout.fd === 'number') {
        fs.writeSync(this.stdout.fd, sequence);
      } else {
        this.writeRaw(sequence);
      }
    } catch {}
    this.active = false;
  }

  log(event, detail = '') {
    if (!this.debug) return;
    try {
      const dir = path.join(__dirname, '..', 'logs');
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, 'tui-debug.log'), `${new Date().toISOString()} ${event} ${detail}\n`);
    } catch {}
  }

  leave() {
    if (!this.active) return;
    this.active = false;
    if (this._boundData) this.stdin.removeListener('data', this._boundData);
    if (this._boundResize) process.removeListener('SIGWINCH', this._boundResize);
    if (this._exitRestore) {
      process.removeListener('exit', this._exitRestore);
      this._exitRestore = null;
    }
    try {
      this.stdin.setRawMode(false);
    } catch {}
    this.stdin.pause();
    this.write('\u001b[2J\u001b[H');
    this.write('\u001b[?2004l');
    this.write('\u001b[?1000l');
    this.write('\u001b[?1006l');
    this.write('\u001b[?7h');
    this.write('\u001b[?25h');
    this.write('\u001b[?1049l');
    if (this._exitHandler) this._exitHandler();
  }

  suspend() {
    if (!this.active || this.suspended) return;
    this.suspended = true;
    if (this._boundData) this.stdin.removeListener('data', this._boundData);
    if (this._boundResize) process.removeListener('SIGWINCH', this._boundResize);
    try {
      this.stdin.setRawMode(false);
    } catch {}
    this.stdin.pause();
    this.write('\u001b[?2004l');
    this.write('\u001b[?1000l');
    this.write('\u001b[?1006l');
    this.write('\u001b[?7h');
    this.write('\u001b[?25h');
    this.write('\u001b[?1049l');
  }

  resume() {
    if (!this.active || !this.suspended) return;
    this.suspended = false;
    this.write('\u001b[?1049h');
    this.write('\u001b[?25l');
    this.write('\u001b[?2004h');
    this.write('\u001b[?1000l');
    this.write('\u001b[?1006l');
    if (this.mouse) {
      this.write('\u001b[?1000h');
      this.write('\u001b[?1006h');
    }
    this.write('\u001b[?7l');
    this.write('\u001b[2J\u001b[H');
    this.resetPaint();
    this.rawMode = false;
    try {
      this.stdin.setRawMode(true);
      this.rawMode = true;
    } catch {}
    this.stdin.setEncoding('utf8');
    this.stdin.on('data', this._boundData);
    process.on('SIGWINCH', this._boundResize);
    this.stdin.resume();
  }

  resetPaint() {
    this._lastLines = [];
    this._lastSize = '';
    this._cursorVisible = false;
    this._cursorKey = '';
  }

  invalidate() {
    this.resetPaint();
  }

  safeLine(line, cols) {
    const text = String(line == null ? '' : line)
      .replace(/\r/g, '')
      .replace(/\n/g, ' ')
      .replace(/\t/g, '  ');
    return truncateAnsi(text, cols);
  }

  render(lines, cursor) {
    if (!this.active || this.suspended) {
      this.write(lines.join('\n') + '\n');
      return;
    }
    const { cols, rows } = this.size();
    const sizeKey = `${cols}x${rows}`;
    const resized = sizeKey !== this._lastSize;
    const full = resized || this._lastLines.length === 0;
    if (full) {
      this.resetPaint();
      this._lastSize = sizeKey;
    }
    const out = [];
    let changed = full;
    // Termux and some multiplexers expose more rows than Node reports. Clear
    // the real bottom rows inside the synchronized paint so a stale shell
    // prompt cannot sit below the status line; a resize clears the whole view.
    if (full) out.push('\u001b[999;1H\u001b[2K\u001b[998;1H\u001b[2K\u001b[997;1H\u001b[2K');
    if (resized) out.push('\u001b[2J');
    for (let row = 0; row < rows; row++) {
      const line = this.safeLine(lines[row] || '', cols);
      if (this._lastLines[row] === line) continue;
      out.push(`\u001b[${row + 1};1H\u001b[2K${line}\u001b[0m`);
      this._lastLines[row] = line;
      changed = true;
    }
    this._lastLines.length = rows;
    if (cursor && cursor.visible) {
      const row = Math.max(1, Math.min(rows, (cursor.row || 0) + 1));
      const col = Math.max(1, Math.min(cols, (cursor.col || 0) + 1));
      const cursorKey = `${row}:${col}`;
      if (!this._cursorVisible || this._cursorKey !== cursorKey) {
        out.push(`\u001b[${row};${col}H\u001b[?25h`);
        this._cursorVisible = true;
        this._cursorKey = cursorKey;
        changed = true;
      }
    } else if (this._cursorVisible) {
      out.push('\u001b[?25l');
      this._cursorVisible = false;
      this._cursorKey = '';
      changed = true;
    }
    if (!changed) return;
    this.write(`\u001b[?2026h${out.join('')}\u001b[?2026l`);
  }

  bell() {
    this.write('\u0007');
  }

  setTitle(title) {
    this.write(`\u001b]0;${title}\u0007`);
  }

  clear() {
    this.resetPaint();
    this.write('\u001b[2J\u001b[H');
  }
}

module.exports = { Terminal };
