'use strict';

const path = require('path');

const PACKAGE_DIR = __dirname;
let loaded = null;

function load() {
  if (loaded) return loaded;
  const mode = require('./node/mode');
  const command = require('./node/command');
  const tools = require('./node/tools');
  require('./register').register();
  try {
    require('../../agent/skills').registerRoot(PACKAGE_DIR);
  } catch {}
  loaded = { mode, command, tools };
  return loaded;
}

function unload() {
  try { require('./register').unregister(); } catch {}
  try { require('../../agent/skills').unregisterRoot(PACKAGE_DIR); } catch {}
  loaded = null;
  for (const file of ['index.js', 'register.js', 'prompt.js', 'node/mode.js', 'node/command.js', 'node/tools.js']) {
    try { delete require.cache[require.resolve(path.join(PACKAGE_DIR, file))]; } catch {}
  }
}

module.exports = {
  PACKAGE_DIR,
  load,
  unload,
  isLoaded: () => Boolean(loaded),
  get mode() { return load().mode; },
  get command() { return load().command; },
  get tools() { return load().tools; },
};
