'use strict';

const incident = require('./incident_replay');
const flake = require('./flake_court');
const drift = require('./behavior_drift');
const hypothesis = require('./hypothesis_tournament');
const experiment = require('./experiment_lab');
const contract = require('./contract_agent');
const calibration = require('./self_model_calibration');
const oncall = require('./oncall');
const docsDoctor = require('./docs_doctor');
const environment = require('./environment_drift');

const modules = {
  incident,
  flake,
  drift,
  hypothesis,
  experiment,
  contract,
  calibration,
  oncall,
  docs: docsDoctor,
  environment,
};

function list() {
  return Object.keys(modules);
}

async function dispatch(action, args = {}) {
  const name = String(action || '').toLowerCase();
  if (name === 'incident') {
    if (Array.isArray(args.commits) && Array.isArray(args.checkResults)) {
      return incident.bisect(args.commits, async (commit, index) => args.checkResults[index] === true, args);
    }
    return { ok: false, skipped: true, reason: 'commits and checkResults are required for a tool-driven bisect' };
  }
  if (name === 'flake') {
    if (typeof args.runTest === 'function') return flake.run(args);
    return flake.classify(args.samples || []);
  }
  if (name === 'drift') {
    if (Array.isArray(args.mutants)) return drift.run(args);
    return drift.compareSnapshots(args.baseline, args.current);
  }
  if (name === 'hypothesis') {
    if (typeof args.probe === 'function') return hypothesis.tournament(args);
    return hypothesis.rank(args.hypotheses || []);
  }
  if (name === 'experiment') {
    if (typeof args.measure === 'function') return experiment.run(args);
    return experiment.scoreVariants(args.variants || [], args.weights || {});
  }
  if (name === 'contract') {
    if (typeof args.check === 'function') return contract.run(args);
    return contract.plan(args);
  }
  if (name === 'calibration') return calibration.calibrate(args.records || [], args);
  if (name === 'oncall') {
    if (typeof args.probe === 'function') return oncall.run(args);
    return oncall.assess(args, args);
  }
  if (name === 'docs') {
    if (typeof args.execute === 'function') return docsDoctor.run(args);
    return { ok: true, blocks: docsDoctor.extractCodeBlocks(args.text || '', args.language || '') };
  }
  if (name === 'environment') {
    if (typeof args.probe === 'function') return environment.run(args);
    return environment.compare(args.expected || {}, args.actual || {});
  }
  return { ok: false, error: `unknown advanced ops action: ${name}`, actions: list() };
}

module.exports = { modules, list, dispatch };
