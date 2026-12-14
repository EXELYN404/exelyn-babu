# Autonomic Evolution Core

The Autonomic Evolution Core is always on. It observes turns and tool calls, builds a live self-model, turns repeated failures into proposals, and applies verified changes without a manual trigger. Only red-zone changes wait for a human.

![Autonomic Evolution Core architecture](../assets/autonomic-architecture-16x9.png)

## Flow

```text
turn / tool call
      |
      v
telemetry + introspection
      |
      v
self-model + weakness scan
      |
      v
evolution queue  --->  red zone?  --->  waiting_human
      |                                      |
      | no                                   | /evolution approve <id>
      v                                      v
isolated git worktree  <---------------------+
      |
      v
verification gate
  syntax | secrets | dangerous APIs | protected paths
  dependency policy | lint | tests | rerun | behavior
      |
      +---- fail ----> remove worktree + branch (rollback)
      |
      +---- pass ----> signed proof + fast-forward merge + changelog
```

## Components

| Module | Responsibility |
| --- | --- |
| `agent/autonomic/paths.js` | State paths and the `EXELYN_AUTONOMIC` switch |
| `agent/autonomic/telemetry.js` | SQLite event store with JSONL fallback |
| `agent/autonomic/introspector.js` | Tool/model/turn observation and failure classification |
| `agent/autonomic/self_model.js` | Live inventory of modules, tools, skills, health, and evolutions |
| `agent/autonomic/metacognition.js` | Reflection, weakness scan, proposal construction |
| `agent/autonomic/evolution_queue.js` | Persistent proposal queue, deduplication, approvals |
| `agent/autonomic/policy.js` | Green/yellow/red classification and freeze state |
| `agent/autonomic/trust_kernel.js` | Hash lock for safety, release, and autonomy files |
| `agent/autonomic/verification_gate.js` | Deterministic checks and signed proof |
| `agent/autonomic/guardian.js` | Hourly budget and three-failure cooldown |
| `agent/autonomic/sandbox.js` | Worktree execution, commit, fast-forward merge, rollback |
| `agent/autonomic/self_healer.js` | Bug-fix patch generation and healing loop |
| `agent/autonomic/self_evolver.js` | New tool/skill generation and registration |
| `agent/autonomic/core.js` | Always-on hooks, worker, metrics, API surface |

## Zones

- **Green:** `.exelyn/plugins/`, `agent/generated_tools/`, `skills/`, `docs/`, `assets/`, `README.md`, `CHANGELOG.md`. Applies automatically after the gate.
- **Yellow:** ordinary `agent/`, `test/`, `tui/`, `gateway/`, `core/`, `server/`, `utils/`, `provider/` changes. Applies automatically after the gate; rollback is immediate on any failure.
- **Red:** package manifests, CI, migrations, `.env`/secrets, safety/firewall files, the autonomy kernel itself, `orchestrator.js`, and the core runtime. The queue stops at `waiting_human`. `/evolution approve <id>` or `POST /api/autonomic/approve` releases it to the same gate; approval never skips verification.

The trust kernel is hashed at startup. If a protected file changes, `trust.status().ok` is false and red-zone automation stays closed until a human reviews it. `POST /api/autonomic/trust/refresh` re-baselines the lock.

## Verification gate

Every proposal must pass:

1. JavaScript syntax for every changed file.
2. Secret scan (private keys, provider keys, GitHub tokens, bearer headers).
3. Dangerous-API scan for green-zone code (`process.env`, `child_process`, `eval`, `new Function`, network calls).
4. Protected-path check (red-zone proposals need an explicit approval).
5. Dependency policy (`package.json`/lockfiles need an explicit approval).
6. ESLint when available.
7. The repository test command.
8. Optional second run (`EXELYN_AUTONOMIC_RERUN=1`).
9. Behavior diff against a pre-change baseline, when a behavior command is configured.
10. A rollback plan.

A pass writes a signed proof to `memory/autonomic/proofs/` and fast-forwards the main branch from the isolated worktree. A failure removes the worktree and branch; the main branch is untouched. The gate never runs on a dirty working tree.

## State

Default state lives in `memory/autonomic/` (gitignored):

- `telemetry.db` or `telemetry.jsonl`
- `self_model.json`
- `evolution_queue.json`
- `reflections.jsonl`
- `metrics.json`
- `evolution_changelog.md`
- `trust_kernel.lock`
- `freeze.json`
- `proofs/`

Worktrees live in `.exelyn/worktrees/` and are removed after merge or rollback.

## API

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/autonomic/status` | GET | Full live status |
| `/api/autonomic/queue` | GET | Proposal queue |
| `/api/autonomic/changelog` | GET | Applied changes |
| `/api/autonomic/health` | GET | Health probe |
| `/api/autonomic/trust` | GET | Trust-kernel state |
| `/api/autonomic/freeze` | POST | Freeze/unfreeze automatic application |
| `/api/autonomic/approve` | POST | Approve or reject a red-zone proposal |
| `/api/autonomic/trust/refresh` | POST | Re-baseline the trust kernel |

## CLI

```text
/evolution
/evolution queue
/evolution changelog
/evolution trust
/evolution freeze
/evolution unfreeze
/evolution approve <id>
/evolution reject <id>
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `EXELYN_AUTONOMIC` | `1` | Master switch |
| `EXELYN_AUTONOMIC_ROOT` | project root | Repository root for state and worktrees |
| `EXELYN_AUTONOMIC_DIR` | `memory/autonomic` | State directory |
| `EXELYN_AUTONOMIC_INTERVAL_MS` | `15000` | Worker cadence |
| `EXELYN_AUTONOMIC_TEST_CMD` | `npm test` | Gate test command |
| `EXELYN_AUTONOMIC_RERUN` | `0` | Run tests twice |
| `EXELYN_AUTONOMIC_LINT` | `1` | ESLint in the gate |
| `EXELYN_AUTONOMIC_BEHAVIOR_CMD` | empty | Behavior diff command |
| `EXELYN_AUTONOMIC_MAX_PER_HOUR` | `6` | Evolution attempts per hour |
| `EXELYN_AUTONOMIC_COOLDOWN_MS` | `900000` | Cooldown after three failures |

## Invariants

- No manual start is required: `main.js`, `daemon.js`, and the remote server start the core.
- No automatic change touches a dirty working tree.
- No automatic change reaches a red-zone file.
- No merge happens without a signed proof.
- No approval bypasses the verification gate.
- A failed gate always leaves the main branch unchanged.
- Three consecutive failures pause automatic evolution for the cooldown window.
