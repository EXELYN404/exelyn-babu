'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const exGraph = require('../agent/ex_graph');
const storage = require('../agent/ex_graph/storage');
const fallback = require('../agent/ex_graph/parsers/fallback');
const graphTools = require('../agent/ex_graph/tools');

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ex-graph-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules\n');
  fs.writeFileSync(path.join(root, 'src', 'core.js'), `'use strict';

const MAX_RETRY = 3;

class Base {
  run() {
    return 1;
  }
}

class Engine extends Base {
  start() {
    return this.prepare();
  }
  prepare() {
    return helper();
  }
}

function helper() {
  return MAX_RETRY;
}

module.exports = { Engine, helper };
`);
  fs.writeFileSync(path.join(root, 'src', 'app.js'), `'use strict';
const { Engine, helper } = require('./core');

function boot() {
  const engine = new Engine();
  engine.start();
  return helper();
}

module.exports = { boot };
`);
  fs.writeFileSync(path.join(root, 'src', 'worker.py'), `import os
from core import helper


class Worker:
    def run(self):
        return helper()


def helper():
    return os.getcwd()
`);
  return root;
}

test.afterEach(() => {
  exGraph.reset();
});

test('builds nodes and edges from a workspace', async () => {
  const root = workspace();
  const engine = new exGraph.EXGraphEngine({ root });
  const result = await engine.syncGraph({ force: true });
  assert.equal(result.ok, true);
  assert.equal(result.files, 3);
  assert.ok(result.nodes > 5, `expected nodes, got ${result.nodes}`);
  assert.ok(result.edges > 5, `expected edges, got ${result.edges}`);

  const ids = new Set(engine.graph.nodes.map((node) => node.id));
  assert.ok(ids.has('src/core.js#class:Engine'));
  assert.ok(ids.has('src/core.js#function:helper'));
  assert.ok(ids.has('src/app.js#function:boot'));
  assert.ok(ids.has('src/worker.py#class:Worker'));
  assert.ok(ids.has('src/worker.py#function:run'));

  const types = new Set(engine.graph.edges.map((edge) => edge.type));
  for (const type of ['DEFINES', 'IMPORTS', 'CALLS', 'INHERITS_OR_IMPLEMENTS']) {
    assert.ok(types.has(type), `missing edge type ${type}`);
  }
  const call = engine.graph.edges.find((edge) => edge.type === 'CALLS' && edge.from === 'src/app.js#function:boot');
  assert.ok(call, 'boot must call something');
  const inherit = engine.graph.edges.find((edge) => edge.type === 'INHERITS_OR_IMPLEMENTS' && edge.from === 'src/core.js#class:Engine');
  assert.equal(inherit.to, 'src/core.js#class:Base');
  const imported = engine.graph.edges.find((edge) => edge.type === 'IMPORTS' && edge.from === 'src/app.js#file');
  assert.equal(imported.to, 'src/core.js#file');
  fs.rmSync(root, { recursive: true, force: true });
});

test('incremental sync re-parses only the file that changed', async () => {
  const root = workspace();
  const engine = new exGraph.EXGraphEngine({ root });
  await engine.syncGraph({ force: true });
  const second = await engine.syncGraph({ force: true });
  assert.equal(second.parsed, 0);
  assert.equal(second.unchanged, 3);

  fs.appendFileSync(path.join(root, 'src', 'app.js'), '\nfunction extra() {\n  return 2;\n}\n');
  const third = await engine.syncGraph({ force: true });
  assert.equal(third.parsed, 1);
  assert.equal(third.unchanged, 2);
  assert.ok(engine.graph.nodes.some((node) => node.name === 'extra'));

  fs.unlinkSync(path.join(root, 'src', 'worker.py'));
  const fourth = await engine.syncGraph({ force: true });
  assert.equal(fourth.removed, 1);
  assert.equal(fourth.files, 2);
  fs.rmSync(root, { recursive: true, force: true });
});

test('search, neighbors, trace, and overview answer agent queries', async () => {
  const root = workspace();
  const engine = new exGraph.EXGraphEngine({ root });
  await engine.syncGraph({ force: true });

  const hits = engine.search('Engine', { limit: 5 });
  assert.equal(hits[0].name, 'Engine');
  assert.equal(hits[0].type, 'class');

  const neighbors = engine.neighbors('src/core.js#class:Engine', { direction: 'both', depth: 1 });
  assert.equal(neighbors.ok, true);
  assert.equal(neighbors.node.name, 'Engine');
  assert.ok(neighbors.callers.some((item) => item.name === 'boot'), 'Engine is used by boot');

  const traced = engine.tracePath('boot', 'helper');
  assert.equal(traced.ok, true);
  assert.equal(traced.found, true);
  assert.ok(traced.hops >= 1);
  assert.equal(traced.path[0].name, 'boot');

  const overview = engine.overview({ top_k: 5 });
  assert.equal(overview.stats.files, 3);
  assert.ok(overview.god_nodes.length > 0);
  assert.ok(overview.modules.length > 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('the graph is persisted and ignored by git', async () => {
  const root = workspace();
  const engine = new exGraph.EXGraphEngine({ root });
  await engine.syncGraph({ force: true });
  const file = storage.graphPath(root);
  assert.ok(fs.existsSync(file));
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.version, storage.VERSION);
  assert.ok(Object.keys(saved.files).length === 3);
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\.exelyn\/$/m);

  const reloaded = new exGraph.EXGraphEngine({ root });
  reloaded.load();
  assert.equal(reloaded.status().nodes, engine.status().nodes);
  fs.rmSync(root, { recursive: true, force: true });
});

test('the lock prevents two syncs from running at once', () => {
  const root = workspace();
  assert.equal(storage.lock(root), true);
  assert.equal(storage.locked(root), true);
  assert.equal(storage.lock(root), false);
  storage.unlock(root);
  assert.equal(storage.locked(root), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('agent tools return compact JSON that fits the runtime cap', async () => {
  const root = workspace();
  const engine = exGraph.get(root);
  await engine.syncGraph({ force: true });
  const ctx = { workspace: root };
  const calls = [
    ['ex_graph_search', { query: 'helper', limit: 5 }],
    ['ex_graph_neighbors', { node_id: 'src/app.js#function:boot', depth: 2 }],
    ['ex_graph_trace_path', { source_query_or_id: 'boot', target_query_or_id: 'Engine' }],
    ['ex_graph_architecture_overview', { top_k: 5 }],
  ];
  for (const [name, args] of calls) {
    const raw = await graphTools[name.replace('ex_graph_', '') === 'trace_path' ? 'tracePath' : name.replace('ex_graph_', '').replace('architecture_overview', 'architectureOverview')](args, ctx);
    assert.ok(raw.length <= 12000, `${name} output too large: ${raw.length}`);
    const parsed = JSON.parse(raw);
    assert.equal(parsed.ok, true);
    assert.ok(parsed.summary, `${name} needs a summary`);
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test('the four graph tools are registered for the agent', () => {
  const tools = require('../agent/modern_tools');
  for (const name of ['ex_graph_search', 'ex_graph_neighbors', 'ex_graph_trace_path', 'ex_graph_architecture_overview']) {
    const tool = tools.get(name);
    assert.ok(tool, `${name} must be registered`);
    assert.equal(tool.toolset, 'search');
  }
});

test('bootstrap loads a saved graph without blocking', async () => {
  const root = workspace();
  const engine = new exGraph.EXGraphEngine({ root });
  await engine.syncGraph({ force: true });
  exGraph.reset();
  const booted = exGraph.bootstrap(root, { background: false });
  assert.ok(booted);
  assert.equal(booted.status().nodes, engine.status().nodes);
  assert.equal(booted.status().state, 'idle');
  fs.rmSync(root, { recursive: true, force: true });
});

test('code questions route the graph tools into the tool surface', () => {
  const router = require('../agent/tool_router');
  const routed = router.route('di mana fungsi execute dipanggil dan apa dependensinya?', {});
  for (const name of ['ex_graph_search', 'ex_graph_neighbors', 'ex_graph_architecture_overview']) {
    assert.ok(routed.tools.includes(name), `${name} must be routable for code questions`);
  }
  const free = router.route('buat file python dan jalankan test', { freeProfile: true, toolBudget: 14, toolTokenBudget: 6000 });
  assert.ok(free.tools.length <= 14, 'free profile budget must stay intact');
});

test('the agent prompt explains the graph workflow', () => {
  const prompt = require('../agent/system_prompt');
  const text = prompt.staticPrompt({ role: 'agent' });
  assert.match(text, /EX-Graph/);
  assert.match(text, /ex_graph_search/);
  assert.match(text, /ex_graph_architecture_overview/);
});

test('the fallback parser still finds declarations', () => {
  const js = fallback.parse('javascript', 'class A {\n  run() {\n    return 1;\n  }\n}\nfunction go() {}\n', 'a.js');
  assert.ok(js.nodes.some((node) => node.name === 'A' && node.type === 'class'));
  assert.ok(js.nodes.some((node) => node.name === 'go' && node.type === 'function'));
  const py = fallback.parse('python', 'class B:\n    def go(self):\n        return 1\n', 'b.py');
  assert.ok(py.nodes.some((node) => node.name === 'B' && node.type === 'class'));
  assert.ok(py.nodes.some((node) => node.name === 'go' && node.type === 'function'));
});
