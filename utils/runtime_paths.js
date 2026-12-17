'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

let installed = false;
let snapshotRoots = [];
let dataRoot = '';

function rootFor(target) {
  if (typeof target !== 'string') return '';
  return snapshotRoots.find((root) => target === root || target.startsWith(root + path.sep)) || '';
}

function isInsideSnapshot(target) {
  return Boolean(rootFor(target));
}

function externalPath(target) {
  return path.join(dataRoot, path.relative(rootFor(target), target));
}

function redirect(target) {
  return isInsideSnapshot(target) ? externalPath(target) : target;
}

function readTarget(target) {
  if (!isInsideSnapshot(target)) return target;
  const external = externalPath(target);
  try {
    return fs.existsSync(external) ? external : target;
  } catch {
    return target;
  }
}

function wrapWrite(name) {
  const original = fs[name];
  if (typeof original !== 'function') return;
  fs[name] = function patched(target, ...args) {
    return original.call(fs, redirect(target), ...args);
  };
}

function wrapRead(name) {
  const original = fs[name];
  if (typeof original !== 'function') return;
  fs[name] = function patched(target, ...args) {
    return original.call(fs, readTarget(target), ...args);
  };
}

function wrapPair(name) {
  const original = fs[name];
  if (typeof original !== 'function') return;
  fs[name] = function patched(from, to, ...args) {
    return original.call(fs, redirect(from), redirect(to), ...args);
  };
}

function wrapExists(name) {
  const original = fs[name];
  if (typeof original !== 'function') return;
  fs[name] = function patched(target, ...args) {
    if (isInsideSnapshot(target)) {
      if (original.call(fs, target, ...args)) return true;
      try {
        return original.call(fs, externalPath(target), ...args);
      } catch {
        return false;
      }
    }
    return original.call(fs, target, ...args);
  };
}

function mergeEntries(snapshotEntries, externalEntries, withFileTypes) {
  if (!withFileTypes) return [...new Set([...snapshotEntries, ...externalEntries])];
  const merged = new Map();
  for (const entry of snapshotEntries) merged.set(entry.name, entry);
  for (const entry of externalEntries) merged.set(entry.name, entry);
  return [...merged.values()];
}

function wrapReaddirSync() {
  const original = fs.readdirSync;
  fs.readdirSync = function patched(target, options) {
    if (!isInsideSnapshot(target)) return original.call(fs, target, options);
    const external = externalPath(target);
    let snapshotEntries = null;
    let externalEntries = null;
    try { snapshotEntries = original.call(fs, target, options); } catch {}
    try { externalEntries = original.call(fs, external, options); } catch {}
    if (snapshotEntries == null) return externalEntries || [];
    if (externalEntries == null) return snapshotEntries;
    return mergeEntries(snapshotEntries, externalEntries, options && options.withFileTypes);
  };
}

function install() {
  if (installed || !process.pkg) return;
  installed = true;
  const entryRoot = process.pkg.entrypoint ? path.dirname(process.pkg.entrypoint) : '';
  snapshotRoots = [...new Set([entryRoot, path.resolve(__dirname, '..')].filter(Boolean))];
  dataRoot = path.resolve(process.env.EXELYN_HOME || path.join(os.homedir(), '.exelyn-babu'));
  fs.mkdirSync(dataRoot, { recursive: true });

  for (const name of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'openSync', 'createWriteStream', 'rmSync', 'rmdirSync', 'unlinkSync', 'chmodSync', 'truncateSync']) wrapWrite(name);
  for (const name of ['readFileSync', 'statSync', 'lstatSync', 'readlinkSync', 'realpathSync']) wrapRead(name);
  wrapReaddirSync();
  for (const name of ['renameSync', 'copyFileSync', 'symlinkSync', 'linkSync']) wrapPair(name);
  wrapExists('existsSync');

  const promises = fs.promises;
  for (const name of ['writeFile', 'appendFile', 'mkdir', 'open', 'rm', 'unlink', 'chmod', 'truncate']) {
    const original = promises[name];
    if (typeof original !== 'function') continue;
    promises[name] = function patched(target, ...args) {
      return original.call(promises, redirect(target), ...args);
    };
  }
  for (const name of ['readFile', 'stat', 'lstat', 'readlink', 'realpath']) {
    const original = promises[name];
    if (typeof original !== 'function') continue;
    promises[name] = function patched(target, ...args) {
      return original.call(promises, readTarget(target), ...args);
    };
  }
  const originalReaddir = promises.readdir;
  if (typeof originalReaddir === 'function') {
    promises.readdir = async function patched(target, options) {
      if (!isInsideSnapshot(target)) return originalReaddir.call(promises, target, options);
      const [snapshotEntries, externalEntries] = await Promise.all([
        originalReaddir.call(promises, target, options).catch(() => null),
        originalReaddir.call(promises, externalPath(target), options).catch(() => null),
      ]);
      if (snapshotEntries == null) return externalEntries || [];
      if (externalEntries == null) return snapshotEntries;
      return mergeEntries(snapshotEntries, externalEntries, options && options.withFileTypes);
    };
  }
  for (const name of ['rename', 'copyFile', 'symlink', 'link']) {
    const original = promises[name];
    if (typeof original !== 'function') continue;
    promises[name] = function patched(from, to, ...args) {
      return original.call(promises, redirect(from), redirect(to), ...args);
    };
  }
}

module.exports = { install, isInsideSnapshot, externalPath, dataRoot: () => dataRoot, snapshotRoots: () => snapshotRoots };
