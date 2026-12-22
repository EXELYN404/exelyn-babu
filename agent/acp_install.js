// Registers the Exelyn ACP agent in an editor without hand-editing JSON.
//
// Zed stores settings as JSONC: comments and trailing commas are legal, so the
// document is spliced as text and everything outside our block is left byte for
// byte. Each write is validated by re-parsing the result against the expected
// object, and the previous file is kept as a backup.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const acpLyn = require('./acp_lyn');

const AGENT_KEY = 'Exelyn';
const BACKUP_SUFFIX = '.exelyn-backup';

function zedSettingsPath(env = process.env) {
  if (process.platform === 'win32') {
    const appData = env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Zed', 'settings.json');
  }
  const configHome = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(configHome, 'zed', 'settings.json');
}

function skipComment(text, index) {
  if (text[index] !== '/' || (text[index + 1] !== '/' && text[index + 1] !== '*')) return index;
  if (text[index + 1] === '/') {
    let i = index;
    while (i < text.length && text[i] !== '\n') i += 1;
    return i;
  }
  let i = index + 2;
  while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
  return i + 2;
}

// Removes the two extensions Zed adds on top of JSON: comments and trailing
// commas. String literals are copied untouched.
function stripJsonc(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      const next = skipComment(text, i);
      if (text[i + 1] === '/') out += '\n';
      i = next - 1;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      for (;;) {
        if (j >= text.length) break;
        if (/\s/.test(text[j])) { j += 1; continue; }
        if (text[j] === '/' && (text[j + 1] === '/' || text[j + 1] === '*')) {
          j = skipComment(text, j);
          continue;
        }
        break;
      }
      if (text[j] === '}' || text[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function parseJsonc(text) {
  const cleaned = stripJsonc(text);
  if (cleaned.trim() === '') return {};
  return JSON.parse(cleaned);
}

function documentStart(text) {
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i])) { i += 1; continue; }
    if (text[i] === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) { i = skipComment(text, i); continue; }
    return i;
  }
  return -1;
}

function lineIndent(text, index) {
  const start = text.lastIndexOf('\n', index) + 1;
  return /^[ \t]*/.exec(text.slice(start))[0];
}

// Matching brace for the object or array that starts at `open`.
function closingBrace(text, open) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) { i = skipComment(text, i) - 1; continue; }
    if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// End of the value that starts at `start`, as an exclusive index.
function valueEnd(text, start) {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  if (text[i] === '{' || text[i] === '[') return closingBrace(text, i) + 1;
  if (text[i] === '"') {
    let escaped = false;
    for (let j = i + 1; j < text.length; j += 1) {
      if (escaped) { escaped = false; continue; }
      if (text[j] === '\\') { escaped = true; continue; }
      if (text[j] === '"') return j + 1;
    }
    return -1;
  }
  let j = i;
  while (j < text.length && text[j] !== ',' && text[j] !== '}' && text[j] !== ']') j += 1;
  return j;
}

// Locates a top-level key inside the object starting at `open` and returns the
// span of its value plus the position of the key itself.
function findTopLevelKey(text, open, key) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  let stringStart = -1;
  let keyName = null;
  let keyStart = -1;

  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') {
        inString = false;
        if (depth === 1) {
          keyName = JSON.parse(text.slice(stringStart, i + 1));
          keyStart = stringStart;
        }
      }
      continue;
    }
    if (ch === '"') { inString = true; stringStart = i; continue; }
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) { i = skipComment(text, i) - 1; continue; }
    if (ch === '{' || ch === '[') { depth += 1; continue; }
    if (ch === ']' || ch === '}') { depth -= 1; continue; }
    if (depth === 1 && ch === ':' && keyName === key) {
      return { keyStart, start: i + 1, end: valueEnd(text, i + 1) };
    }
    if (depth === 1 && ch === ',') { keyName = null; keyStart = -1; }
  }
  return null;
}

function findAgentServers(text) {
  const match = /"agent_servers"\s*:\s*\{/.exec(text);
  if (!match) return null;
  return { keyStart: match.index, open: match.index + match[0].length - 1 };
}

function indentBlock(descriptor, indent) {
  return JSON.stringify(descriptor, null, 2)
    .split('\n')
    .map((line, index) => (index === 0 ? line : `${indent}${line}`))
    .join('\n');
}

function renderWithAgentServers(text, descriptor) {
  const root = documentStart(text);
  const close = closingBrace(text, root);
  if (close === -1) throw new Error('settings file has an unbalanced root object');
  const rootIndent = lineIndent(text, close);
  const keyIndent = `${rootIndent}  `;
  const head = text.slice(0, close).replace(/[\s,]*$/, '');
  const separator = head.endsWith('{') ? '\n' : ',\n';
  const body = `"agent_servers": {\n${keyIndent}  "${AGENT_KEY}": ${indentBlock(descriptor, `${keyIndent}  `)}\n${keyIndent}}`;
  return `${head}${separator}${keyIndent}${body}\n${rootIndent}${text.slice(close)}`;
}

function renderEntry(text, parsed, descriptor) {
  const block = findAgentServers(text);
  if (!block) return renderWithAgentServers(text, descriptor);

  const found = findTopLevelKey(text, block.open, AGENT_KEY);
  if (found) {
    return `${text.slice(0, found.start)} ${indentBlock(descriptor, lineIndent(text, found.keyStart))}${text.slice(found.end)}`;
  }

  const close = closingBrace(text, block.open);
  const blockIndent = lineIndent(text, block.keyStart);
  const entryIndent = `${blockIndent}  `;
  const head = text.slice(0, close).replace(/[\s,]*$/, '');
  const separator = Object.keys(parsed.agent_servers || {}).length === 0 ? '\n' : ',\n';
  const entry = `"${AGENT_KEY}": ${indentBlock(descriptor, entryIndent)}`;
  return `${head}${separator}${entryIndent}${entry}\n${blockIndent}${text.slice(close)}`;
}

function removeEntry(text, parsed) {
  const block = findAgentServers(text);
  if (!block) return text;
  const found = findTopLevelKey(text, block.open, AGENT_KEY);
  if (!found) return text;

  if (Object.keys(parsed.agent_servers || {}).length === 1) {
    const close = closingBrace(text, block.open);
    return `${text.slice(0, block.open)}{}${text.slice(close + 1)}`;
  }

  let start = found.keyStart;
  const commaBefore = text.lastIndexOf(',', start - 1);
  if (text.slice(commaBefore + 1, start).trim() === '') start = commaBefore;

  let end = found.end;
  let probe = end;
  while (probe < text.length && /[ \t]/.test(text[probe])) probe += 1;
  if (text[probe] === ',') {
    end = probe + 1;
    while (end < text.length && /\s/.test(text[end])) end += 1;
  }
  return `${text.slice(0, start)}${text.slice(end)}`;
}

function installZed(options = {}) {
  const file = options.file || zedSettingsPath(options.env);
  const descriptor = options.descriptor || acpLyn.agentDescriptor();
  const exists = fs.existsSync(file);
  const original = exists ? fs.readFileSync(file, 'utf8') : '';
  const parsed = exists ? parseJsonc(original) : {};
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${file} does not contain a JSON object`);
  }

  const current = parsed.agent_servers && parsed.agent_servers[AGENT_KEY];
  if (current && JSON.stringify(current) === JSON.stringify(descriptor)) {
    return { file, status: 'unchanged', descriptor };
  }

  const text = exists && original.trim() !== ''
    ? renderEntry(original, parsed, descriptor)
    : `${JSON.stringify({ agent_servers: { [AGENT_KEY]: descriptor } }, null, 2)}\n`;

  const expected = { ...parsed, agent_servers: { ...(parsed.agent_servers || {}), [AGENT_KEY]: descriptor } };
  if (JSON.stringify(parseJsonc(text)) !== JSON.stringify(expected)) {
    throw new Error(`refusing to write ${file}: the merged result did not match the expected settings`);
  }

  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (exists) fs.writeFileSync(`${file}${BACKUP_SUFFIX}`, original);
  fs.writeFileSync(file, text);
  return { file, status: current ? 'updated' : 'added', descriptor, backup: exists ? `${file}${BACKUP_SUFFIX}` : null };
}

function uninstallZed(options = {}) {
  const file = options.file || zedSettingsPath(options.env);
  if (!fs.existsSync(file)) return { file, status: 'no-settings' };
  const original = fs.readFileSync(file, 'utf8');
  const parsed = parseJsonc(original);
  if (!parsed.agent_servers || !parsed.agent_servers[AGENT_KEY]) {
    return { file, status: 'not-installed' };
  }

  const text = removeEntry(original, parsed);
  const expected = { ...parsed, agent_servers: { ...parsed.agent_servers } };
  delete expected.agent_servers[AGENT_KEY];
  if (JSON.stringify(parseJsonc(text)) !== JSON.stringify(expected)) {
    throw new Error(`refusing to write ${file}: the removal did not match the expected settings`);
  }

  fs.writeFileSync(`${file}${BACKUP_SUFFIX}`, original);
  fs.writeFileSync(file, text);
  return { file, status: 'removed', backup: `${file}${BACKUP_SUFFIX}` };
}

// A desktop entry turns setup into a double-click: no terminal, no arguments.
function writeShortcut(options = {}) {
  const home = options.home || os.homedir();
  const target = options.file || path.join(home, '.local', 'share', 'applications', 'exelyn-acp.desktop');
  const root = path.join(__dirname, '..');
  const body = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Connect Exelyn to Zed',
    'Comment=Register the Exelyn ACP agent in the Zed settings',
    `Exec=${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(root, 'main.js'))} acp --install`,
    'Terminal=false',
    'Categories=Development;',
    '',
  ].join('\n');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, body, { mode: 0o755 });
  return { file: target };
}

// Starts the agent the way an editor would and checks the first frame.
function verify(descriptor = acpLyn.agentDescriptor(), options = {}) {
  const timeout = options.timeoutMs || 15000;
  return new Promise((resolve) => {
    const child = spawn(descriptor.command, descriptor.args, {
      env: { ...process.env, ...(descriptor.env || {}), EXELYN_AMBIENT: '0', EXELYN_KERNEL: '0', ...(options.env || {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buffer = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill('SIGTERM'); } catch {}
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, reason: `no handshake within ${timeout}ms` }), timeout);
    child.on('error', (err) => finish({ ok: false, reason: err.message }));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf('\n');
      if (newline === -1) return;
      const line = buffer.slice(0, newline).trim();
      try {
        const message = JSON.parse(line);
        finish({
          ok: Boolean(message.result && message.result.protocolVersion),
          protocolVersion: message.result && message.result.protocolVersion,
          reason: message.error ? message.error.message : '',
        });
      } catch {
        finish({ ok: false, reason: `unexpected first frame: ${line.slice(0, 120)}` });
      }
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } })}\n`);
  });
}

module.exports = { AGENT_KEY, zedSettingsPath, stripJsonc, parseJsonc, installZed, uninstallZed, writeShortcut, verify };
