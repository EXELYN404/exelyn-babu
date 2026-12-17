const THEME = {
  background: '#09090b',
  foreground: '#e4e4e7',
  cursor: '#fafafa',
  cursorAccent: '#09090b',
  selectionBackground: 'rgba(255, 255, 255, 0.18)',
};

const state = {
  term: null,
  fit: null,
  ws: null,
  host: null,
  queue: [],
  exited: false,
  catalogue: '',
  retries: 0,
  retryTimer: 0,
  fitting: 0,
};

const $ = (id) => document.getElementById(id);

function token() {
  try {
    return localStorage.getItem('exelyn_token') || '';
  } catch {
    return '';
  }
}

function send(payload) {
  if (state.ws && state.ws.readyState === 1) {
    state.ws.send(JSON.stringify(payload));
    return true;
  }
  return false;
}

export function refitTerminal() {
  if (!state.term || !state.fit || !state.host) return;
  if (!state.host.clientWidth || !state.host.clientHeight) return;
  if (state.fitting) return;
  state.fitting = requestAnimationFrame(() => {
    state.fitting = 0;
    try {
      state.fit.fit();
    } catch {}
  });
}

function connect() {
  if (!state.term) return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${location.host}/api/term?token=${encodeURIComponent(token())}&cols=${state.term.cols}&rows=${state.term.rows}`;
  state.exited = false;
  let socket;
  try {
    socket = new WebSocket(url);
  } catch (err) {
    state.term.write(`\r\n\x1b[38;5;245mterminal tidak tersedia: ${err.message}\x1b[0m\r\n`);
    return;
  }
  state.ws = socket;

  socket.addEventListener('open', () => {
    state.retries = 0;
    for (const chunk of state.queue.splice(0)) state.term.write(chunk);
    refitTerminal();
  });

  socket.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (msg.t === 'd') state.term.write(msg.d);
    if (msg.t === 'ready') {
      state.catalogue = msg.shell || '';
      const cwd = $('term-cwd');
      if (cwd) cwd.textContent = msg.cwd ? msg.cwd.split('/').pop() || '/' : 'workspace';
      state.term.write(`\x1b[38;5;245m${msg.shell} · ${msg.cwd}\x1b[0m\r\n`);
    }
    if (msg.t === 'exit') {
      state.exited = true;
      state.term.write(`\r\n\x1b[38;5;245m[session ended${msg.code === undefined ? '' : ` · exit ${msg.code}`}]\x1b[0m\r\n`);
    }
  });

  socket.addEventListener('close', () => {
    if (state.ws !== socket) return;
    state.ws = null;
    if (state.exited) return;
    if (state.retries < 6) {
      const delay = Math.min(2000, 150 * 2 ** state.retries);
      state.retries += 1;
      state.retryTimer = setTimeout(connect, delay);
      return;
    }
    state.term.write('\r\n\x1b[38;5;245m[terminal tidak tersambung · tekan + untuk sesi baru]\x1b[0m\r\n');
  });
  socket.addEventListener('error', () => {});
}

export function ensureTerminal() {
  if (state.term) {
    if (!state.ws && !state.exited && !state.retryTimer) connect();
    return state.term;
  }
  state.host = $('term-host');
  const Terminal = window.Terminal;
  const FitAddon = window.FitAddon && window.FitAddon.FitAddon;
  if (!state.host || !Terminal) return null;

  state.term = new Terminal({
    theme: THEME,
    fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, monospace",
    fontSize: 13,
    lineHeight: 1.32,
    letterSpacing: 0,
    cursorBlink: true,
    cursorStyle: 'bar',
    scrollback: 5000,
    allowTransparency: false,
    convertEol: false,
    smoothScrollDuration: 0,
    macOptionIsMeta: true,
  });

  if (FitAddon) {
    state.fit = new FitAddon();
    state.term.loadAddon(state.fit);
  }
  const WebLinksAddon = window.WebLinksAddon && window.WebLinksAddon.WebLinksAddon;
  if (WebLinksAddon) state.term.loadAddon(new WebLinksAddon());

  state.term.open(state.host);
  state.term.onData((data) => {
    if (!send({ t: 'd', d: data })) state.queue.push(data);
  });
  state.term.onResize(({ cols, rows }) => send({ t: 'r', c: cols, r: rows }));

  if (window.ResizeObserver) {
    const observer = new window.ResizeObserver(() => refitTerminal());
    for (const node of [$('bottom'), state.host]) if (node) observer.observe(node);
  }
  window.addEventListener('resize', () => refitTerminal());
  requestAnimationFrame(() => {
    refitTerminal();
    state.term.focus();
  });
  connect();
  return state.term;
}

export function restartTerminal() {
  const term = ensureTerminal();
  if (!term) return;
  clearTimeout(state.retryTimer);
  state.retryTimer = 0;
  state.retries = 0;
  if (state.ws) {
    const stale = state.ws;
    state.ws = null;
    state.exited = true;
    try {
      stale.close();
    } catch {}
  }
  state.queue.length = 0;
  term.reset();
  if (state.fit) refitTerminal();
  connect();
  term.focus();
}

export function clearTerminal() {
  if (state.term) state.term.clear();
}

export function killTerminal() {
  send({ t: 'k' });
  if (state.term) state.term.write('\r\n\x1b[38;5;245m[session killed]\x1b[0m\r\n');
}

export function runInTerminal(command) {
  const term = ensureTerminal();
  if (!term) return;
  const payload = `${command}\r`;
  if (!send({ t: 'd', d: payload })) state.queue.push(payload);
  term.focus();
}

export function terminalText() {
  if (!state.term) return '';
  const selection = state.term.getSelection();
  if (selection) return selection;
  const buffer = state.term.buffer.active;
  const lines = [];
  for (let i = 0; i < buffer.length; i += 1) {
    const line = buffer.getLine(i);
    if (line) lines.push(line.translateToString(true));
  }
  return lines.join('\n').trim();
}

export function shellLabel() {
  return state.catalogue;
}
