'use strict';
const { createAdapter } = require('./compat_adapter');
module.exports = createAdapter({ keyEnv: 'MISTRAL_API_KEY', hostname: 'api.mistral.ai', path: '/v1/chat/completions', model: 'mistral-small-latest' });
