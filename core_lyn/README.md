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
./build.sh            # dist/exelyn-kernel and dist/exelyn-acp
./build.sh --asan     # both binaries with an -asan suffix (memory checks)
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

## ACP server

`src/acp.lyn` compiles to `dist/exelyn-acp`, an Agent Client Protocol v1 server
over stdio. It owns the protocol framing, the policy gate, and the audit trail;
the turn itself runs in the Node runtime so both entry points share one agent.

```bash
node main.js acp --lyn               # from the repository root, after ./build.sh
node main.js acp --print-config      # Zed / agent_servers snippet for an editor
```

An editor can also launch the binary directly:

```bash
EXELYN_ROOT=/path/to/exelyn-babu dist/exelyn-acp
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `EXELYN_ROOT` | current directory | Repository root used to locate `main.js` |
| `EXELYN_ACP_DATA` | `~/.exelyn/acp` | Ledger database directory |
| `EXELYN_ACP_BACKEND` | `node` | Backend executable |
| `EXELYN_ACP_BACKEND_ARGS` | `<root>/main.js run` | Backend arguments before the prompt |
| `EXELYN_ACP_TIMEOUT_MS` | `600000` | Per-turn timeout |
| `EXELYN_ACP_*_LIMIT` | `200000` / `100` / `100` / `200` | Token, step, command, and tool-call budgets passed to the policy gate |

Behavior:

- `initialize` reports protocol version 1 with no session loading and no auth methods.
- `session/new` pins a workspace directory for the session.
- `session/prompt` runs `policy_evaluate` first. A denied prompt returns `stopReason: "refusal"` and never reaches the backend.
- Thoughts, tool calls, tool results, and the final message are streamed as `session/update` notifications.
- Every prompt and every result is appended to the ledger (`acp.prompt`, `acp.result`, `acp.denied`) with the output SHA-256, so the turn history can be verified with the same chain as the kernel.
- `session/cancel` is acknowledged. A turn already running finishes, because the stdio loop is sequential.
- `mcpServers` from `session/new` is ignored; the runtime reads `mcp.json`.

The server flushes stdout after every frame. The Lyn runtime writes through
stdio buffering, so a frame is invisible to the client until it is flushed.

## Tests

```bash
node --test test/kernel_bridge.test.js
node --test test/acp_lyn.test.js
```

The suite starts a real kernel on a random port, exercises every route, checks the hash chain under 50 concurrent appends, mirrors `memory_engine.saveLongTerm`, and compiles a tool end to end with `agent/kernel_forge.js`.

## Runtime notes

The Lyn HTTP runtime keeps connections alive and serves each persistent connection from one of its eight worker threads. The bridge reuses sockets with a pool capped at eight (`EXELYN_KERNEL_MAX_SOCKETS`), which keeps all workers available while removing per-request connection setup.
