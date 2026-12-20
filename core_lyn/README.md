# Exelyn Kernel (LYN)

The kernel is a local, compiled daemon written in [Lyn](https://github.com/lyn-lang/lyn). It owns the decisions that must survive a model swap:

- **Policy** — one allow/deny gate for file, shell, and budget decisions.
- **Memory ledger** — an append-only SHA-256 hash chain with idempotent writes.
- **Evidence** — a per-turn ledger that refuses a success claim when a mutation has no newer passing verification.
- **Missions** — a durable queue with leases, retries, dead letters, and priorities.
- **Forge** — staged source plus a binary registry for self-built tools.

The Node agent talks to it through `agent/kernel_bridge.js`. When the kernel is not running, every helper degrades to a no-op and the agent behaves as before.

## Build

```bash
cd core_lyn
./build.sh            # dist/exelyn-kernel
./build.sh --asan     # dist/exelyn-kernel-asan (memory checks)
```

Requires Lyn **>= 1.0.1** on `PATH` (or `LYN_BIN`).

## Run

```bash
EXELYN_KERNEL_TOKEN=change-me ./dist/exelyn-kernel
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `EXELYN_KERNEL_PORT` | `7420` | Listen port |
| `EXELYN_KERNEL_DATA` | `memory/kernel` | Ledger DB, lock dir, forged tools |
| `EXELYN_KERNEL_TOKEN` | random | Bearer token; the bridge shares it with the child |
| `EXELYN_KERNEL_URL` | — | Attach to an already-running kernel instead of spawning |
| `EXELYN_KERNEL_FAIL_CLOSED` | `0` | Deny tool calls when the kernel is unreachable |

The Node runtime starts the kernel automatically unless `EXELYN_KERNEL=0`. Use `/kernel status`, `/kernel verify`, `/kernel start`, and `/kernel stop` in the CLI.

## API

All routes except `/v1/health` require `Authorization: Bearer <token>`.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/v1/health` | Liveness plus ledger height and mission counts |
| POST | `/v1/policy/evaluate` | `{tool, path, command, workspace, *budgets}` → `{decision, reason}` |
| POST | `/v1/evidence/record` | `{turn_id, kind, tool, ok, summary}` |
| POST | `/v1/evidence/verify` | `{turn_id, claim_success}` → allow/deny |
| POST | `/v1/memory/append` | `{kind, workspace, session_id, payload, idem_key}` |
| GET | `/v1/memory/query?q=&limit=` | Newest matching entries |
| GET | `/v1/memory/ledger/verify` | Recompute the chain |
| POST | `/v1/missions/enqueue` | `{kind, goal, workspace, priority}` |
| POST | `/v1/missions/claim` | `{worker, lease_ms}` |
| POST | `/v1/missions/complete` | `{id, status, result, error}` |
| GET | `/v1/missions/stats` | Counts by state |
| POST | `/v1/forge/build` | Stage `{name, source}` |
| POST | `/v1/forge/complete` | Record verification and binary metadata |
| GET | `/v1/forge/list` | Registry |

## Tests

```bash
node --test test/kernel_bridge.test.js
```

The suite starts a real kernel on a random port, exercises every route, checks the hash chain under 50 concurrent appends, mirrors `memory_engine.saveLongTerm`, and compiles a tool end to end with `agent/kernel_forge.js`.

## Runtime notes

The Lyn HTTP runtime keeps connections alive and serves each persistent connection from one of its eight worker threads. The bridge reuses sockets with a pool capped at eight (`EXELYN_KERNEL_MAX_SOCKETS`), which keeps all workers available while removing per-request connection setup.
