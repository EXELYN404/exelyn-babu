# Ambient Intelligence & Proactive Background Indexing

## Purpose

Exelyn should not spend the first turn rediscovering the repository. The ambient engine keeps a Living Project State fresh in the background and injects a compact, grounded context block before the model runs.

## Components

| File | Responsibility |
|---|---|
| `core/ambient_engine/watcher.js` | Recursive filesystem events, 750 ms debounce, ignored-tree filtering, git-trigger polling. |
| `core/ambient_engine/git_hooks.js` | Idempotent `post-commit` and `post-merge` hooks; sends `SIGUSR2` and touches the trigger file. |
| `core/ambient_engine/hasher.js` | SHA-256 file hashes and a Merkle root for incremental indexing. |
| `core/ambient_engine/knowledge_graph.js` | AST/regex hybrid parser and SQLite WAL + FTS5 graph: symbols, imports, endpoints, commands, env vars, features, TODOs. |
| `core/ambient_engine/precomputer.js` | Writes `world_model.json` and `ambient_snapshot.md`: architecture, features, recent activity, FAQ, capability matrix. |
| `core/ambient_engine/context_injector.js` | Reads the snapshot and runs sub-10 ms FTS/graph queries; builds `[AMBIENT_PROJECT_STATE]`. |
| `core/ambient_engine/daemon_manager.js` | PID lock, detached daemon lifecycle, status, stop, restart. |
| `core/ambient_engine/daemon_process.js` | Long-lived worker with heartbeat and restart-on-failure. |
| `core/ambient_engine/index.js` | Public engine API used by the orchestrator, CLI, TUI, and server. |

## Turn flow

1. `orchestrator.run()` resolves the workspace. No setup or user command is required; ambient is enabled by default.
2. `ambient.ensure()` starts or reuses the daemon and waits until the snapshot is ready (up to 1.2 seconds by default; set `EXELYN_AMBIENT_WAIT_MS` to change it). If the daemon cannot start, it falls back to an in-process indexer.
3. `ambient.context(input)` reads the snapshot and queries the graph by user intent.
4. The block is placed in both JSON and native system prompts.
5. The prompt rule tells the model to answer from `[AMBIENT_PROJECT_STATE]` when the answer is certainly present, without calling `list_files`, `find_by_name`, or `grep`.
6. File readers remain available for edits and line-level inspection.

## Storage

- `.agents/ambient_state/living_graph.db` — SQLite WAL database with FTS5.
- `.agents/ambient_state/world_model.json` — machine-readable Living Project State.
- `.agents/ambient_state/ambient_snapshot.md` — compact human/model-readable snapshot.
- `.agents/ambient_state/status.json` — daemon status and benchmark counters.
- `.agents/ambient_state/ambient.pid` — single-instance lock.

The state directory is local and ignored by git.

## Optional Diagnostics

These commands are not required for normal use; the engine starts automatically.

```bash
node main.js ambient status
node main.js ambient start
node main.js ambient stop
node main.js ambient scan
node main.js ambient context "fitur apa saja yang sudah ada?"
npm run ambient:bench
```

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `EXELYN_AMBIENT` | enabled | Set `0` to disable. |
| `EXELYN_AMBIENT_DEBOUNCE_MS` | `750` | Watcher debounce window. |
| `EXELYN_AMBIENT_MAX_FILES` | `2500` | Index cap. |
| `EXELYN_AMBIENT_MAX_FILE_BYTES` | `524288` | Per-file cap. |
| `EXELYN_AMBIENT_STATE_DIR` | `<workspace>/.agents/ambient_state` | Override state location. |
| `EXELYN_AMBIENT_DAEMON` | enabled | Set `0` for an in-process engine. |

## Verification

`npm run ambient:bench` removes generated state, performs a cold start, runs 30 context queries, creates and deletes a dummy feature file, and checks graph plus snapshot visibility. It writes `memory/benchmarks/ambient-benchmark.json`.
