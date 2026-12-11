'use strict';

const { App } = require('./app');

async function launch(options = {}) {
  try { require('../agent/curator').start(); } catch {}
  const app = options.app || new App(options);
  try {
    const started = await app.launch();
    return started ? app : null;
  } catch (err) {
    try {
      app.term.leave();
    } catch {}
    throw err;
  }
}

module.exports = { launch, App };
