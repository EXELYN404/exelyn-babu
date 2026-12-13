'use strict';

const MODULE_NAMES = { github: 'github_models' };

function moduleFor(provider) {
  return require(`./${MODULE_NAMES[provider] || provider}`);
}

async function call(provider, prompt, options = {}) {
  const adapter = moduleFor(provider);
  if (typeof adapter.call !== 'function') throw new Error(`provider ${provider} has no call() adapter.`);
  return adapter.call(prompt, options);
}

async function chat(provider, messages, options = {}) {
  const adapter = moduleFor(provider);
  if (typeof adapter.chat !== 'function') throw new Error(`provider ${provider} has no chat() adapter.`);
  return adapter.chat(messages, options);
}

module.exports = { moduleFor, call, chat };
