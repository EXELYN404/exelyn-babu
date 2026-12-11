'use strict';
const { createAdapter } = require('./compat_adapter');
module.exports = createAdapter({ keyEnv: 'CEREBRAS_API_KEY', hostname: 'api.cerebras.ai', path: '/v1/chat/completions', model: 'llama3.1-8b' });
