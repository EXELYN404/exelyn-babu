'use strict';
const { createAdapter, fromUrl } = require('./compat_adapter');
module.exports = createAdapter(() => {
  const base = String(process.env.EXELYN_CUSTOM_BASE_URL || '').replace(/\/$/, '');
  if (!base) throw new Error('EXELYN_CUSTOM_BASE_URL not yet in-set.');
  const parsed = fromUrl(base);
  return {
    keyEnv: 'EXELYN_CUSTOM_API_KEY',
    allowNoKey: true,
    hostname: parsed.hostname,
    port: parsed.port,
    path: `${parsed.path.replace(/\/$/, '')}/chat/completions`,
    model: process.env.EXELYN_CUSTOM_MODEL || 'custom-model',
  };
});
