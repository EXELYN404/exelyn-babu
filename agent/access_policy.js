'use strict';

const engine = require('./policy_engine');

module.exports = {
  FILE: engine.FILE,
  DEFAULT: engine.DEFAULT,
  readPolicy: engine.readPolicy,
  evaluate: engine.evaluate,
  status: engine.status,
  init: engine.init,
  matches: engine.matches,
  regexMatches: engine.regexMatches,
  audit: engine.audit,
  recentAudit: engine.recentAudit,
};
