'use strict';

const paths = require('./paths');

const DEFAULTS = {
  routes: 0,
  fastRoutes: 0,
  shadowRuns: 0,
  shadowWins: 0,
  swarmRuns: 0,
  swarmConsensus: 0,
  staged: 0,
  cacheHits: 0,
  a2aDiscovered: 0,
  a2aBlocked: 0,
  capabilityGaps: 0,
  lastUpdate: null,
};

function read(workspace) {
  return { ...DEFAULTS, ...paths.readJson(paths.files(workspace).metrics, {}) };
}

function write(workspace, value) {
  const next = { ...value, lastUpdate: new Date().toISOString() };
  paths.writeJson(paths.files(workspace).metrics, next);
  return next;
}

function bump(workspace, name, amount = 1) {
  const current = read(workspace);
  current[name] = (Number(current[name]) || 0) + amount;
  return write(workspace, current);
}

function recordRoute(workspace, route) {
  const current = read(workspace);
  current.routes = (Number(current.routes) || 0) + 1;
  if (route?.mode === 'fast') current.fastRoutes = (Number(current.fastRoutes) || 0) + 1;
  return write(workspace, current);
}

function status(workspace) {
  return read(workspace);
}

module.exports = { read, write, bump, recordRoute, status, DEFAULTS };
