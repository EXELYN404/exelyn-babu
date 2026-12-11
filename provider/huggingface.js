'use strict';
const { createAdapter } = require('./compat_adapter');
module.exports = createAdapter({
  keyEnv: 'HF_TOKEN',
  hostname: 'router.huggingface.co',
  path: '/v1/chat/completions',
  model: 'meta-llama/Llama-3.1-8B-Instruct',
});
