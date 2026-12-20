# Legacy archive

This directory keeps code that is no longer part of the active runtime. It is
excluded from the test runner and from every production import path. The files
are retained for history and for anyone who wants to compare the old role
pipeline with the current agent loop.

Archived in the Exelyn Kernel migration:

- `core/babu_*` — the early Babu memory, compression, navigation, and cache
  helpers. Durable memory now lives in `utils/memory_engine.js`,
  `utils/durable_memory.js`, and the Exelyn Kernel ledger.
- `core/orchestrator/SmartOrchestrator.js` and `core/router/intentRouter.js` —
  the first intent router, replaced by `agent/tool_router.js`,
  `agent/task_frame.js`, and `agent/hyper_autonomy/adaptive_router.js`.
- `agent/legacy_orchestrator.js`, `agent/roles/`, `agent/pipeline/` — the
  classifier → decider → role pipeline, replaced by `agent/modern_loop.js`.
- `agent/task_planner.js` — the old queue planner; `daemon.js` now calls the
  main orchestrator directly.
- `agent/chatter/` and `agent/react_runner.js` — early conversation and ReAct
  helpers, replaced by `agent/modern_loop.js` (`runSimpleChat` and `runNative`).
- `test/chatter-persona.test.js`, `test/self-awareness.test.js` — tests for the
  archived conversation helpers.

`agent/roles/tool_caller.js` was not dead: it backs the `/tool` command and the
Termux tool list. It moved to `tools/termux_tool_caller.js`.

Nothing here is imported by active code. Do not add new imports to this tree.
