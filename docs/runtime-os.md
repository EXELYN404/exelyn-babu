# Runtime OS

Runtime OS is the automatic trust and operations layer for every Exelyn turn. It is enabled by default. A normal `modern_loop.run()` starts a proof session, issues a capability token, creates a task contract, records tool calls, captures replay data, updates mission control, and finalizes a signed proof before returning the answer.

No manual activation is required.

## Stages

| Stage | Automatic behavior | Artifact |
|---|---|---|
| 1. Proof-Carrying Runtime | Every tool call, browser action, subagent call, and final answer is appended to the signed attestation chain. | `memory/runtime/proofs/<run-id>.json` |
| 2. Capability Tokens | A signed token scopes the run to its workspace, allowed paths, network policy, command policy, and budget. | token attached to `ctx.capabilityToken` |
| 3. Deterministic Replay + Behavior CI | Tool inputs and outputs are recorded as a replay trajectory; repeated goals are compared for behavior drift. | `memory/trajectories/`, `memory/replay/`, `.exelyn/behavior-ci/` |
| 4. Causal Decision Ledger + Identity | The goal, decision, evidence, outcome, and proof root are recorded; every run is signed by an Ed25519 agent identity. | `memory/decisions/`, `.exelyn/identity/` |
| 5. Contracts + Skill Supply Chain | A signed task contract requires a proof root before release; successful runs can promote procedural skills with provenance. | `.exelyn/contracts/`, `.exelyn/skill-supply/` |
| 6. Hybrid Runtime + Mission Control | Proof and replay artifacts are mirrored locally; live run state is available through the mission API. | `.exelyn/runtime/mirror/`, `.exelyn/mission/` |
| 7. World-Model Dry Run + Policy Learning | Each tool call is risk-scored before execution; repeated approvals and denials produce policy suggestions. | `.exelyn/policy-learning/` |

## Verification

```bash
node -e "const r=require('./agent/runtime_os'); console.log(r.verify('<run-id>'))"
```

Or use the agent tool:

```text
runtime_os {"action":"status"}
runtime_os {"action":"verify","run_id":"run-..."}
runtime_os {"action":"replay","run_id":"run-..."}
```

## HTTP API

```text
GET /api/runtime
GET /api/runtime/verify?runId=...
GET /api/runtime/replay?runId=...
GET /api/mission-control
```

## Defaults

Runtime OS is on by default. Emergency kill switches are available only for debugging:

```bash
EXELYN_RUNTIME_OS=0
EXELYN_CAPABILITY_TOKENS=0
EXELYN_BEHAVIOR_CI=0
EXELYN_DECISION_LEDGER=0
EXELYN_MISSION_CONTROL=0
EXELYN_WORLD_MODEL=0
EXELYN_POLICY_LEARNING=0
```

The normal product path does not require any of these variables.
