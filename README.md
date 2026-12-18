<div align="center">

<img src="./assets/banner-tui.svg" alt="EXELYN AGENT — banner TUI" width="472">

# EXELYN BABU

**A terminal-native coding agent that proves its work.**

Plan, build, verify, and resume from one TUI — on desktop, in Termux, or over SSH.

[![Release](https://img.shields.io/github/v/release/EXELYN404/exelyn-babu?style=for-the-badge&logo=github&label=release&color=111111)](https://github.com/EXELYN404/exelyn-babu/releases)
[![Stars](https://img.shields.io/github/stars/EXELYN404/exelyn-babu?style=for-the-badge&logo=github&label=stars&color=111111)](https://github.com/EXELYN404/exelyn-babu/stargazers)
[![Node](https://img.shields.io/badge/node-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-111111?style=for-the-badge)](./LICENSE)

[English](README.md) · [Bahasa Indonesia](README.id.md)

</div>

<p align="center">
  <img src="./assets/tui-preview.png" alt="Exelyn Babu TUI" width="1100">
</p>

## Differential capabilities

This README intentionally focuses on capabilities that are not standard terminal-agent behavior. Generic chat, provider catalogs, and command lists are omitted.

Exelyn treats autonomy as an evidence problem: every expensive action has a dry-run, a proof, and an explicit gate before it changes code, opens a pull request, rolls back a deployment, or promotes a candidate.

Community: [Telegram](https://t.me/exelynagentcommunity)

### Autonomy kernel
The kernel starts automatically with the TUI, plain CLI, daemon, and remote server. It turns failed turns, failed verification commands, service outages, and idle maintenance opportunities into durable missions with retries, verification, checkpoints, and a learning record. Missions are deduplicated, bounded by a deadline, and guarded by an autonomy level before any write. A failed command is repaired and re-verified; a repeated failure becomes a recovery skill instead of an endless retry loop.

### Hyper-Autonomy Engine
Always-on local routing classifies each turn and selects fast, shadow, swarm, or discovery. Router learning records per-mode outcomes and recommends a safer mode without downgrading high-risk work. Heavy promotion stays fail-closed and budget-gated.

### Causal incident replay
When CI or production fails, Exelyn can binary-search a commit range, replay the culprit in isolation, and produce a regression test before a fix is allowed. The result is a root-cause trail, not a guessed patch.

### Flake Court
Repeated runs are classified as stable, flaky, or real failure. Flaky tests can be quarantined with evidence; real failures continue to the repair path. This prevents false fixes caused by nondeterministic tests.

### Behavioral drift and mutation lab
Characterization snapshots detect behavior changes that ordinary tests miss. Mutation scores expose weak tests, and strengthening is gated by `apply` plus an explicit callback.

### Hypothesis tournament
For a hard bug, competing hypotheses are probed and ranked by evidence and confidence. Only the surviving hypothesis can produce a patch, which reduces single-guess debugging.

### Autonomous experiment lab
Two or more variants are measured against weighted metrics, such as speed, memory, errors, and token cost. Promotion requires a measured winner and an explicit gate.

### Cross-repo contract agent
When an API, schema, or data format changes, Exelyn finds impacted dependents, runs contract checks, and can open coordinated PRs only with approval.

### Self-model calibration
The agent scores its own confidence calibration with a Brier score and requests approval when confidence is low or poorly calibrated. Autonomy grows only when the model can predict its own success.

### Autonomous on-call
Error rate, latency, and deploy age are combined into an incident assessment. A recent deploy can trigger a rollback recommendation, but rollback runs only through an explicit gate.

### Executable docs doctor
Documentation code blocks are extracted and executed. Broken examples become test failures instead of stale prose.

### Environment drift healer
Expected and actual Node, config, lockfile, permission, or runtime values are compared. Safe drift can be repaired only with `apply`; ambiguous drift is reported for a human decision.

### Delivery autopilot
CI failure → logs → fix → verify → optional push/PR. Push and PR creation require `allowPush`/`allowPr`; the default is dry-run.

### Canary and dependency audit
Baseline and current health are compared before promotion; rollback requires an explicit gate. Dependency findings become severity-filtered remediation plans, not silent upgrades.

### Evidence-first safety
All advanced operations default to read-only or dry-run. Code changes, rollbacks, PRs, repairs, and promotions require `apply` plus an explicit callback. Signed proofs, budget gates, and fail-closed shadow promotion remain in the loop.

### Screen and live control
EXELYN can watch a local screen stream and act on it without moving heavy models into RAM. Screen frames are change-gated, compressed, and timestamped; the planner emits one atomic action per line and a fast decision model answers quick checks. Four modes are available: Background works inside the target app, Drive controls pointer and keyboard with opt-in, Guide points and circles without clicking, and Dry-Run simulates safely. Password fields are never read, risky actions wait behind a confirmation gate, and pressing Esc twice within one second stops everything. The same engine is exposed over a local WebSocket session and a token-protected MCP endpoint.

### Web workbench
Choosing the Web Workbench in setup starts it automatically in the background, opens `http://127.0.0.1:12001/`, and keeps it alive after the terminal closes. `npm run web` starts or reuses the same background service; `npm run web:stop` stops it, and `npm run web:uninstall` removes the login autostart entry. The single binary exposes the same controls as `--web`, `--web-stop`, `--web-status`, and `--web-uninstall`. The desktop layout uses a conversation rail, a centered chat canvas with a model picker and screen-mode switch, and a right inspector for files, preview, live screen, 3D studio, and settings. Code and file previews keep full syntax colors, the original mascot animation stays full-color, and the composer floats above the stream. Below 960px the rail and inspector become slide-over drawers, the bottom navigation stays reachable, and safe-area insets keep the composer above the keyboard. Screen sharing streams change-gated frames into the live panel; `Esc` twice triggers the emergency stop. The access token is stored in `web/.token`.

### Proactive chat and direct reply
A local-first daemon turns notifications, file changes, and calendar events into missions through a zero-token pre-filter. Safe work runs automatically, file changes run with an automatic snapshot and an Undo shortcut, and irreversible actions wait for approval. EXELYN starts conversations on its own when something matters, uses LOW, MEDIUM, and HIGH urgency, and accepts free-form replies directly from Android and Windows notifications. Replies land in the same SQLite thread and the result is reported back to the notification and the chat.

## Commands for the new layer

| Command | Capability |
| --- | --- |
| `/autonomy kernel` | Live autonomy kernel status: missions, triggers, guard, learning, and timers |
| `/hyper` | Route, learning, delivery plan, memory, docs audit, and advanced ops overview |
| `/hyper learning` | Per-mode success and latency learning |
| `/hyper delivery <command>` | Dry-run CI repair and delivery plan |
| `/hyper memory` | Memory deduplication and compaction preview |
| `/hyper docs` | Documentation path audit |
| `/hyper ops` | Advanced operations: incident, flake, drift, hypothesis, experiment, contract, calibration, on-call, docs, environment |
| `exelyn screen start` | Local screen session server and MCP endpoint |
| `exelyn screen status` | Runtime status from the local engine or a running server |
| `exelyn screen mode <mode>` | Switch Background, Drive, Guide, or Dry-Run |
| `exelyn screen run "<goal>"` | Execute one screen instruction with the planner |
| `exelyn screen stop` | Emergency stop and shutdown |
| `exelyn screen mcp` | Serve the screen tools over MCP stdio |

Advanced operations are also available through `POST /api/hyper/ops` and the `hyper_autonomy` tool with `action: "ops"`.

## Install

Linux, ChromeOS Linux, and Termux:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
exelyn-babu --plain   # setup
exelyn-babu           # TUI
exelyn-babu --web     # Web Workbench
```

Pin a release when needed:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v2.23.10/install-v2.23.10.sh | bash
```

From source:

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm run setup
npm start             # TUI
npm run web           # Web Workbench (background)
```

Requires Node.js 20+ and Git. Docker, Chromium, Ollama, and Termux:API are optional.

## Update

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
```

Pin a release when needed:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v2.23.10/install-v2.23.10.sh | bash
```

For a source checkout:

```bash
npm run update
```

## Community

Join the Telegram community for releases, demos, and implementation notes: [t.me/exelynagentcommunity](https://t.me/exelynagentcommunity)

#AI #AIAgents #AutonomousAgents #AgenticAI #AIAutomation #LLM #CodingAgent #DevTools #DevOps #SRE #AIOps #CICD #CodeReview #Observability #Testing #SelfHealing #IncidentResponse #OpenSource #Linux #Termux #NodeJS #MCP #BuildInPublic

## License

MIT. See [LICENSE](./LICENSE).

## About Exelyn Research

**EXELYN BABU** is developed by **Exelyn Research**, an independent AI research and engineering organization building self-verifying autonomous agents and self-healing software infrastructure.

- **Research & Articles:** Read our introductory note on [Medium](https://exelynresearch.medium.com/exelyn-research-moving-beyond-prompt-driven-ai-to-self-verifying-autonomous-systems-5a172bfcce78) and [Dev.to](https://dev.to/exelyn-research/exelyn-research-moving-beyond-prompt-driven-ai-to-self-verifying-autonomous-systems-4dm0).
- **Community:** Join our discussions on [Telegram](https://t.me/exelynagentcommunity).
