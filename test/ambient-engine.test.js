"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { installGitHooks } = require("../core/ambient_engine/git_hooks");
const manager = require("../core/ambient_engine/daemon_manager");

const sqliteAvailable = (() => {
  try {
    require("node:sqlite");
    return true;
  } catch {
    return false;
  }
})();
let AmbientEngine;
let KnowledgeGraph;
let parseFile;
if (sqliteAvailable) {
  ({ AmbientEngine } = require("../core/ambient_engine"));
  ({ KnowledgeGraph, parseFile } = require("../core/ambient_engine/knowledge_graph"));
}
const graphTest = { skip: sqliteAvailable ? false : "node:sqlite is unavailable on this Node version" };

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "exelyn-ambient-test-"));
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "app.js"), [
    '"use strict";',
    'function helloWorld() { return process.env.AMBIENT_HELLO; }',
    'class Greeter { greet() { return "hi"; } }',
    'app.get("/api/hello", (req, res) => res.end(helloWorld()));',
    'const helper = require("./helper");',
    '// TODO: replace demo endpoint',
    '',
  ].join("\n"));
  fs.writeFileSync(path.join(root, "src", "helper.js"), "module.exports = { add: (a, b) => a + b };\n");
  fs.writeFileSync(path.join(root, "README.md"), "# Ambient fixture\n");
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "fixture", scripts: { test: "node --test", build: "node build.js" } }, null, 2));
  return root;
}

test("AST graph indexes symbols, endpoints, imports, features, and FTS", graphTest, () => {
  const root = fixture();
  const state = path.join(root, "state");
  process.env.EXELYN_AMBIENT_STATE_DIR = state;
  const graph = new KnowledgeGraph(path.join(state, "graph.db"));
  graph.open();
  const text = fs.readFileSync(path.join(root, "src", "app.js"), "utf8");
  const parsed = parseFile("src/app.js", text);
  assert.ok(parsed.symbols.some((item) => item.name === "helloWorld"));
  assert.ok(parsed.symbols.some((item) => item.name === "Greeter"));
  assert.ok(parsed.endpoints.some((item) => item.method === "GET" && item.path === "/api/hello"));
  assert.ok(parsed.edges.some((item) => item.to === "./helper"));
  assert.ok(parsed.envvars.some((item) => item.name === "AMBIENT_HELLO"));
  assert.ok(parsed.features.some((item) => item.name === "helloWorld"));
  graph.indexFile("src/app.js", text, fs.statSync(path.join(root, "src", "app.js")), "hash");
  assert.equal(graph.stats().files, 1);
  assert.ok(graph.search("helloWorld").length >= 1);
  assert.ok(graph.features(20).some((item) => item.name === "helloWorld"));
  graph.close();
  fs.rmSync(root, { recursive: true, force: true });
});

test("cold start, watcher mutation, snapshot update, and deletion", graphTest, async () => {
  const root = fixture();
  process.env.EXELYN_AMBIENT_STATE_DIR = path.join(root, "state");
  process.env.EXELYN_AMBIENT_DEBOUNCE_MS = "250";
  const engine = new AmbientEngine({ workspace: root, debounceMs: 250 });
  const started = Date.now();
  engine.init({ cold: true });
  const coldMs = Date.now() - started;
  assert.equal(engine.status().active, true);
  assert.ok(engine.status().files >= 3);
  assert.ok(engine.status().symbols >= 2);
  assert.ok(engine.status().features >= 3);
  assert.ok(engine.status().commands >= 2);
  assert.ok(coldMs < 5000, `cold start took ${coldMs}ms`);

  const dummy = path.join(root, "src", "ambient_dummy_feature.js");
  fs.writeFileSync(dummy, "function ambientDummyFeature() { return process.env.AMBIENT_DUMMY; }\n");
  await new Promise((resolve) => setTimeout(resolve, 1400));
  assert.ok(engine.graph.search("ambientDummyFeature").length >= 1);
  assert.match(fs.readFileSync(path.join(root, "state", "ambient_snapshot.md"), "utf8"), /ambientDummyFeature/);

  fs.unlinkSync(dummy);
  await new Promise((resolve) => setTimeout(resolve, 1400));
  assert.equal(engine.graph.search("ambientDummyFeature").length, 0);
  assert.doesNotMatch(fs.readFileSync(path.join(root, "state", "ambient_snapshot.md"), "utf8"), /ambientDummyFeature/);

  const config = require("../core/ambient_engine/config");
  const originalWalk = config.walkFiles;
  let walks = 0;
  config.walkFiles = (...args) => { walks += 1; return originalWalk(...args); };
  const query = engine.context("fitur apa saja yang sudah ada?");
  config.walkFiles = originalWalk;
  assert.equal(walks, 0);
  assert.match(query.text, /\[AMBIENT_PROJECT_STATE\]/);
  assert.match(query.text, /AMBIENT AWARENESS RULE/);
  assert.match(query.text, /helloWorld/);
  assert.ok(query.latencyMs < 20, `query latency ${query.latencyMs}ms`);
  engine.close();
  delete process.env.EXELYN_AMBIENT_STATE_DIR;
  delete process.env.EXELYN_AMBIENT_DEBOUNCE_MS;
  fs.rmSync(root, { recursive: true, force: true });
});

test("git hooks install once and remain executable", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "exelyn-ambient-hooks-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  const first = installGitHooks(root);
  assert.ok(first.some((item) => item.installed));
  const second = installGitHooks(root);
  assert.ok(second.every((item) => item.unchanged || !item.installed));
  for (const name of ["post-commit", "post-merge"]) {
    const file = path.join(root, ".git", "hooks", name);
    const body = fs.readFileSync(file, "utf8");
    assert.match(body, /exelyn-ambient/);
    assert.match(body, /SIGUSR2|kill -USR2/);
    assert.ok(fs.statSync(file).mode & 0o100);
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test("daemon manager uses a single pid lock and stops cleanly", graphTest, async () => {
  const root = fixture();
  const state = path.join(root, "state");
  process.env.EXELYN_AMBIENT_STATE_DIR = state;
  const first = manager.start({ workspace: root });
  const second = manager.start({ workspace: root });
  assert.equal(first.ok, true);
  assert.equal(second.alreadyRunning || second.pid === first.pid, true);
  let status = null;
  for (let index = 0; index < 30; index += 1) {
    status = manager.status({ workspace: root });
    if (status.active && status.files >= 3) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(status.active, true);
  assert.ok(status.files >= 3);
  const stopped = manager.stop({ workspace: root });
  assert.equal(stopped.ok, true);
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(manager.status({ workspace: root }).active, false);
  delete process.env.EXELYN_AMBIENT_STATE_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});
