# Hyper-Autonomy Engine

The Hyper-Autonomy Engine is the always-on routing layer above the Autonomic Evolution Core. It classifies every turn with a local heuristic, selects the right execution strategy, and keeps expensive work budget-gated.

The implementation lives in `agent/hyper_autonomy/` (not `core/hyper_autonomy/`) because this repository keeps agent subsystems under `agent/`.

## Flow

```text
turn
  |
  v
adaptive router (< 10 ms, no LLM)
  |
  +---- light ----------> ambient context
  +---- high risk ------> shadow candidate plan
  +---- multi-domain ---> swarm role plan
  +---- capability gap --> local A2A/MCP catalog discovery
  |
  v
agent loop
  |
  v
idle 3 s
  |
  v
speculative staging cache
  |
  +---- matching next request --> sub-500 ms cache read
  +---- different request -----> discard stale draft
```

## Components

| Module | Responsibility |
| --- | --- |
| `adaptive_router.js` | Heuristic risk, domain, capability-gap, and engine selection in under 10 ms |
| `shadow_simulator.js` | 2-3 isolated git worktrees, test/security/lint/complexity scoring, winner promotion |
| `swarm_genesis.js` | Ephemeral Architect, Implementer, Security, and QA descriptors with adversarial consensus |
| `intent_predictor.js` | Idle prediction, staging cache, and sub-500 ms matching |
| `a2a_discovery.js` | Local MCP/A2A catalog scan and Guardian gate |
| `guardian.js` | Hourly budget and cooldown after repeated failures |
| `router_learning.js` | Per-mode outcome scoring and a safe recommendation that never downgrades high risk to fast |
| `delivery_autopilot.js` | CI failure → fix → verify → optional push/PR orchestration, plus regression-test capture |
| `canary.js` | Baseline/current health comparison with an explicit rollback gate |
| `dependency_audit.js` | npm audit parsing and severity-filtered remediation plans |
| `memory_consolidator.js` | Deduplication, tag merging, and capped memory compaction |
| `docs_sync.js` | Documentation path audit for stale or missing references |
| `incident_replay.js` | Binary-search a commit range, replay the culprit, and gate a fix |
| `flake_court.js` | Repeated-run classification of stable, flaky, and real failures |
| `behavior_drift.js` | Characterization snapshot comparison and mutation-score gate |
| `hypothesis_tournament.js` | Evidence-ranked competing root-cause hypotheses |
| `experiment_lab.js` | Weighted variant measurement and gated promotion |
| `contract_agent.js` | Cross-repo dependent discovery and contract checks |
| `self_model_calibration.js` | Brier-score calibration and approval recommendation |
| `oncall.js` | Error/latency/deploy-age incident assessment and rollback gate |
| `docs_doctor.js` | Extract and execute documentation code blocks |
| `environment_drift.js` | Expected/actual environment comparison and gated repair |
| `ops.js` | Safe dispatcher for the advanced operations |
| `metrics.js` | `autonomy_metrics.json` counters |
| `core.js` | Always-on turn hooks, API surface, status, and orchestration |

## Safety corrections

The original prompt assumed that heavy code changes should be generated and merged automatically on every high-risk turn. That is not safe without a concrete candidate and a clean repository. The production behavior is:

- The router is always on and records every decision.
- A2A/MCP discovery is automatic for capability gaps, but only scans local catalogs.
- Intent staging is automatic after the idle window and never touches user files.
- Shadow promotion requires at least two concrete candidates, a clean working tree, passing tests, passing syntax and secret/dangerous-API checks, and a fast-forward merge.
- Swarm roles are ephemeral descriptors; they do not create persistent processes. A reviewer veto blocks the result.
- A caller must provide a `runner` for shadow candidate generation or swarm execution. Without a runner the engine returns a plan instead of spending tokens.
- All heavy actions are budget-gated by `guardian.js`; it also pauses background work when host load or memory crosses the configured limits. Disable the engine with `EXELYN_HYPER=0`.
- Shadow runs take an atomic per-workspace lock, so two turns cannot promote code at the same time. Stale locks from dead processes are recovered.
- Candidate writes reject traversal and symlink escapes; a candidate cannot write outside its worktree.
- Swarm roles have a bounded timeout, and a crashed or timed-out reviewer blocks consensus instead of being ignored.
- Delivery autopilot is dry-run by default. Push and PR creation require `allowPush`/`allowPr`; it never publishes on its own.
- Canary rollback requires `apply` and an explicit rollback callback. Dependency findings produce a review plan, not an automatic upgrade.
- Router learning is advisory: it records outcomes and recommends a mode, but never overrides high-risk routing.
- Advanced operations are evidence-first: bisect, flake, drift, hypothesis, experiment, contract, calibration, on-call, docs, and environment checks default to read-only/dry-run. Any fix, rollback, PR, or promotion requires `apply` plus an explicit callback.

## State

Default state is under `.agents/hyper_state/`:

```text
autonomy_metrics.json
staging_cache.json
learning.json
memory_consolidated.json
guardian.json
a2a_audit.jsonl
shadow.lock
shadows/
proofs/
swarms/
```

The directory is gitignored. Shadow worktrees are temporary and are removed after scoring or promotion.

## Integration

- `agent/modern_loop.js` calls `beginTurn` before the runtime loop and `finishTurn` after it.
- `agent/modern_tools.js` records capability-gap signals from tool results.
- `main.js`, `daemon.js`, and `server/remote.js` start the engine automatically.
- `hyper_autonomy` tool: `status`, `route`, `staged`, `metrics`, `learning`, `delivery-plan`, `canary`, `dependency`, `memory-consolidate`, `docs-audit`, `ops`, `discover`.
- TUI: `/hyper [status|route <task>|staged [query]|metrics|learning|delivery <command>|memory|docs|ops|discover <need>]`.
- HTTP: `/api/hyper/status`, `/api/hyper/metrics`, `/api/hyper/learning`, `/api/hyper/staged`, `/api/hyper/discover`, `/api/hyper/docs/audit`, `POST /api/hyper/route`, `POST /api/hyper/delivery/plan`, `POST /api/hyper/canary`, `POST /api/hyper/dependency`, `POST /api/hyper/memory/consolidate`, `POST /api/hyper/ops`.

## Tests

`test/hyper-autonomy.test.js` covers:

1. Router classification and latency.
2. Two shadow worktrees, scoring, winner merge, and cleanup.
3. Dirty tree and fewer-than-two-candidate rejection.
4. All-candidate failure with no merge and full cleanup.
5. Secret-bearing and syntax-broken candidate rejection.
6. Hanging candidate timeout and cleanup.
7. Root moving during evaluation (non-fast-forward merge refusal).
8. Concurrent shadow runs and stale-lock recovery.
9. Traversal and symlink-escape rejection.
10. Signed proof verification and tamper detection.
11. Dynamic swarm roles and adversarial consensus.
12. Reviewer veto, crash, and timeout blocking.
13. Provider execution only after explicit opt-in.
14. Staged unit-test draft with a sub-500 ms cache read.
15. Stale draft discard, consume/clear, and timer cancellation.
16. A2A/MCP Guardian blocking shell, `.env`, insecure URLs, credentials, and permissions.
17. Corrupt catalog tolerance and blocked-connection audit.
18. Resource-pressure pause, hourly budget, and cooldown.
19. Always-on core hooks and metrics.
20. `executeRoute` skip/run behavior.
21. Hyper API status, metrics, learning, staging, discovery, delivery, canary, dependency, memory, docs, and route validation.
22. TUI `/hyper` status, route, metrics, learning, delivery, memory, docs, and staging paths.
23. Router learning recommendation and high-risk safety.
24. Delivery dry-run, push/PR approval gates, and regression capture.
25. Canary health comparison and rollback approval.
26. Dependency audit parsing and severity filtering.
27. Memory consolidation deduplication and dry-run writes.
28. Documentation path audit.
29. Commit bisect, incident replay, and fix gating.
30. Flake classification and quarantine approval.
31. Behavior drift and mutation-score gating.
32. Hypothesis tournament evidence ranking.
33. Experiment scoring and promotion approval.
34. Cross-repo contract discovery and PR gating.
35. Self-model calibration and approval recommendation.
36. On-call assessment and rollback gating.
37. Executable docs extraction and failure reporting.
38. Environment drift comparison and repair gating.
39. Advanced ops dispatcher, API, and TUI entry.
