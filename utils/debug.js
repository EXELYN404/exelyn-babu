'use strict';

function debugEnabled() {
  const value = String(process.env.DEBUG || '').trim().toLowerCase();
  return ['1', 'true', 'yes', 'on', 'debug', '*'].includes(value);
}

module.exports = { debugEnabled };
