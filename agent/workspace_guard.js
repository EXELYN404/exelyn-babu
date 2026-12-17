'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const SYSTEM_PREFIXES = [
  '/bin', '/sbin', '/usr/bin', '/usr/sbin', '/usr/local/bin', '/usr/local/sbin',
  '/opt/homebrew/bin', '/opt/local/bin', '/nix/store', '/snap/bin', '/dev/null',
  '/dev/stdin', '/dev/stdout', '/dev/stderr',
];

function rootFor(ctx = {}) {
  return path.resolve(String(ctx.workspace || ctx.root || process.cwd()));
}

function inside(target, root) {
  return target === root || target.startsWith(root + path.sep);
}

function isSystemPath(target) {
  return SYSTEM_PREFIXES.some((prefix) => target === prefix || target.startsWith(prefix + path.sep));
}

function stripQuotes(value) {
  return String(value || '').replace(/^['"]|['"]$/g, '');
}

function candidatePath(token, root) {
  const raw = stripQuotes(token)
    .replace(/^[0-9]*[<>]+/, '')
    .replace(/^[([{]+|[)\]}.,;:]+$/g, '');
  if (!raw) return null;
  if (raw === '..' || raw.startsWith('../') || raw.startsWith('..\\')) {
    return path.resolve(root, raw);
  }
  if (raw === '~' || raw.startsWith('~/')) return path.resolve(os.homedir(), raw === '~' ? '.' : raw.slice(2));
  if (raw === '$HOME' || raw === '${HOME}') return path.resolve(os.homedir());
  if (raw.startsWith('$HOME/')) return path.resolve(os.homedir(), raw.slice(6));
  if (raw.startsWith('${HOME}/')) return path.resolve(os.homedir(), raw.slice(8));
  if (raw === '$PWD' || raw === '${PWD}') return path.resolve(root);
  if (raw.startsWith('$PWD/')) return path.resolve(root, raw.slice(5));
  if (raw.startsWith('${PWD}/')) return path.resolve(root, raw.slice(7));
  if (path.isAbsolute(raw)) return path.resolve(raw);
  return path.resolve(root, raw);
}

function realInside(target, root) {
  try {
    const real = fs.realpathSync(target);
    return inside(real, root);
  } catch {
    return true;
  }
}

const HTML_TAGS = /^(?:\/?(?:html|head|body|title|meta|link|style|script|div|span|main|section|article|header|footer|nav|ul|ol|li|p|a|h[1-6]|img|button|input|label|select|option|textarea|svg|path|g|circle|rect|line|br|hr))$/i;
const ABSOLUTE_ROOTS = /^\/(?:etc|home|root|var|usr|opt|tmp|workspace|proc|sys|dev|bin|sbin|lib|lib64|mnt|media|srv|boot|run|snap)(?:\/|$)/;

function candidateTarget(token, root) {
  const raw = stripQuotes(token)
    .replace(/^[0-9]*[<>]+/, '')
    .replace(/^[([{]+|[)\]}.,;:]+$/g, '');
  if (!raw) return null;
  if (HTML_TAGS.test(raw) || raw === '/*' || raw === '//') return null;
  if (raw === '/') return path.parse(root).root;
  if (path.isAbsolute(raw)) {
    if (!ABSOLUTE_ROOTS.test(raw) && !/^\/[^/]+\.[A-Za-z0-9]+$/.test(raw)) return null;
  }
  return candidatePath(token, root);
}

function heredocLines(text) {
  const lines = [];
  let heredoc = '';
  for (const line of String(text || '').split('\n')) {
    if (heredoc) {
      if (line.trim() === heredoc) heredoc = '';
      continue;
    }
    lines.push(line);
    const match = line.match(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/);
    if (match) heredoc = match[2];
  }
  return lines;
}

const FS_COMMAND = /^(?:ls|cat|find|du|tree|stat|head|tail|less|more|grep|rg|wc|file|realpath|readlink|tar|zip|unzip|cp|mv|rm|mkdir|touch|chmod|chown|ln|sed|awk|sort|uniq|diff|source|\.)$/;

function scanLine(line, root) {
  const tokens = String(line || '').match(/(?:[^\s"'`;&|<>()]+|"[^"]*"|'[^']*')/g) || [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const value = token.includes('=') && !token.startsWith('=') ? token.slice(token.indexOf('=') + 1) : token;
    if (value === '/' && !FS_COMMAND.test(tokens[index - 1] || '')) continue;
    const target = candidateTarget(value, root);
    if (!target) continue;
    if (inside(target, root) && realInside(target, root)) continue;
    if (isSystemPath(target)) continue;
    return target;
  }
  return null;
}

function assertCommand(command, ctx = {}) {
  if (ctx.fullAccess || ctx.allowOutside) return;
  const root = rootFor(ctx);
  const text = String(command || '');
  if (!text.trim()) return;

  for (const line of heredocLines(text)) {
    if (!line.trim()) continue;
    if (/(?:^|[;&|]\s*)cd\s+(?:\/(?:\s|$|["'])|~(?=\s|$|["']))/i.test(line)) {
      throw new Error(`Access outside the workspace is blocked: cd outside ${root} is not allowed.`);
    }
    if (/(?:^|[;&|]\s*)cd\s+(?:[^;&|]*?)(?:\.\.(?:\/|["']|\s|$)|\$HOME|\$\{HOME\}|~(?:\/|["']|\s|$))/i.test(line)) {
      throw new Error(`Access outside the workspace is blocked: cd outside ${root} is not allowed.`);
    }
    if (/\bgit\s+-C\s+(?:\/|~)/i.test(line) || /\b(?:npm|pnpm|yarn|bun)\s+--prefix\s+(?:\/|~)/i.test(line)) {
      throw new Error(`Access outside the workspace is blocked. Run the command from the workspace root or use a relative path.`);
    }
    if (/\b(?:python3?|node|bash|sh|zsh)\s+(?:\/|~)/i.test(line)) {
      const target = scanLine(line, root);
      if (target && !inside(target, root) && !isSystemPath(target)) {
        throw new Error(`Access outside the workspace is blocked: ${target}. Write the script inside ${root} and run it with a relative path.`);
      }
    }
    const outside = scanLine(line, root);
    if (outside) {
      throw new Error(`Access outside the workspace is blocked: ${outside}. Work only inside ${root}; use relative paths.`);
    }
  }
}

module.exports = { assertCommand, rootFor, inside, isSystemPath, scanLine };
