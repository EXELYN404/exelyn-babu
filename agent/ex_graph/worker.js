'use strict';

// Detached worker: builds or refreshes .exelyn/ex-graph.json without holding
// up the agent turn that spawned it.
const { EXGraphEngine } = require('./index');

async function main() {
  const root = process.argv[2] || process.cwd();
  const engine = new EXGraphEngine({ root });
  const result = await engine.syncGraph({ force: true });
  process.exit(result && result.ok === false ? 1 : 0);
}

main().catch(() => process.exit(1));
