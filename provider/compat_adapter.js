'use strict';

const compat = require('./openai_compat');

function messagesFor(prompt, options = {}) {
  if (Array.isArray(options.messages)) return options.messages;
  if (options.systemPrompt) {
    return [
      { role: 'system', content: options.systemPrompt },
      { role: 'user', content: prompt },
    ];
  }
  return [{ role: 'user', content: prompt }];
}

function createAdapter(configFactory) {
  function config(options = {}) {
    const value = typeof configFactory === 'function' ? configFactory(options) : configFactory;
    return {
      ...value,
      model: options.model || value.model,
    };
  }

  async function chat(messages, options = {}) {
    return compat.chat(messages, options, config(options));
  }

  async function chatStream(messages, options = {}, onDelta, onReset) {
    return compat.chatStream(messages, options, config(options), onDelta, onReset);
  }

  async function call(prompt, options = {}) {
    const result = await chat(messagesFor(prompt, options), options);
    return result.content || '';
  }

  async function stream(prompt, options = {}, onToken) {
    const result = await chatStream(messagesFor(prompt, options), options, onToken);
    return result.content || '';
  }

  return { call, chat, chatStream, stream };
}

function fromUrl(url) {
  const parsed = new URL(url);
  return {
    hostname: parsed.hostname,
    port: parsed.port || undefined,
    path: parsed.pathname,
  };
}

module.exports = { createAdapter, messagesFor, fromUrl };
