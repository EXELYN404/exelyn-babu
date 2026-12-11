'use strict';
const { createAdapter } = require('./compat_adapter');
module.exports = createAdapter({
  keyEnv: 'GITHUB_TOKEN',
  hostname: 'models.github.ai',
  path: '/inference/chat/completions',
  model: 'openai/gpt-4o-mini',
  headers: { Accept: 'application/vnd.github+json' },
});
