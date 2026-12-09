'use strict';

const { App } = require('./app');

async function launch(options = {}) {
  const app = options.app || new App(options);
  const started = await app.launch();
  return started ? app : null;
}

module.exports = { launch, App };
