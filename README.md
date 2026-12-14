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

## What makes it different

Most agents stop when a command exits. Exelyn is built for the parts that are hard: keeping work alive across restarts, proving that a change is actually verified, and recovering without burning the step budget.

- **Durable autonomy.** Jobs, Kanban cards, cron runs, batches, and subagents live in local memory. Restart the TUI and queued work is still there; steer, inspect, or cancel it while it runs. Subagent output is validated against a JSON schema before it returns to the parent.
- **Replay and fork.** `/replay` merges traces, job events, and trajectories into one timeline. Jump to a step, inspect the exact state, or fork a new job from that checkpoint. `/undo` restores files; `/redo` reapplies them.
- **Evidence gate.** Every mutation, verification, and source is recorded. A final answer is rejected when it claims success after a failed verification, a red web audit, or a file change made after the last check.
- **Hybrid repo context.** Auto-context combines path/symbol matches, file content, and a semantic index, then keeps the best six files. Explicit references still work (`@file:path:10-40`, `@folder:path`, `@diff`, `@staged`, `@url:...`). Old tool output is pruned, and compaction happens at task boundaries without dropping the plan or evidence.
- **Skill intelligence.** 723 curated skills are selected with BM25, task/path triggers, and tool/profile filters. Prompts carry summaries; `skill_view` and `invoke_skill` load the full procedure only when needed, and `skill_run` executes supporting scripts with approval.
- **Verified web work.** Web tasks use a task frame, source audit, and Chromium render checks at 390/768/1440 px. A gate holds the final answer until high-severity findings are fixed.
- **Live Telegram telemetry.** Telegram replies stream thinking, tool activity, terminal output, and the final answer with throttled HTML edits, collapsible reasoning, and automatic pagination under the 4,096-character limit.
- **Bounded speed and recovery.** Prompt cache, first-token watchdog, provider fallback, output pruning, and a deterministic critic keep normal turns fast. Recovery is capped, requires new evidence, and reports a blocker instead of looping.
- **Live self-model.** The agent reads its own package metadata, source tree, tool registry, toolsets, profiles, docs, git state, and runtime, then answers identity, capability, architecture, and version questions from that live snapshot instead of a stale template or a web search.
- **Open agent protocols.** A2A 1.0 discovery, task lifecycle, and streaming; AG-UI event streams for user-facing apps; MCP client and server; ACP agents. The same runtime is callable by another agent, a web client, an IDE, or a local process.
- **Structured output contracts.** JSON Schema validation with automatic extraction, normalization, and recovery when the model returns an invalid shape.
- **Proof-carrying handoffs.** Every A2A completion carries a signed, replayable proof bundle that another agent verifies before trusting the result.
- **Runtime OS.** Every turn automatically issues a scoped capability token, records a signed proof chain, captures deterministic replay data, mirrors artifacts locally, and exposes live state through `/api/runtime` and `/api/mission-control`.
- **Autonomic Evolution Core.** Always-on telemetry, self-model, trust kernel, and verification gate. Verified green/yellow fixes and new tools apply automatically; red-zone changes wait for one human approval. Inspect it with `/evolution` or `/api/autonomic/status`. See the [architecture diagram](assets/autonomic-architecture-16x9.png).
- **Hyper-Autonomy Engine.** Always-on local routing for high-risk shadow simulations, multi-domain swarm roles, speculative staging, and local A2A/MCP discovery. Heavy promotion stays fail-closed and budget-gated. Inspect it with `/hyper` or `/api/hyper/status`. See [docs/hyper-autonomy.md](docs/hyper-autonomy.md).
- **Identity, contracts, and behavior CI.** Ed25519 agent identity, proof-gated task contracts, escrowed releases, and behavior-drift checks run without configuration.
- **World-model guardrails and policy learning.** Tool calls are risk-scored and dry-run before execution; repeated approvals and denials become reviewable policy suggestions.
- **Provider-agnostic, local-first.** Hosted providers, local Ollama, and any OpenAI-compatible server share one workflow. Keys stay in a local vault; Docker sandboxing is optional.

## Install

Linux, ChromeOS Linux, and Termux:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
exelyn-babu --plain   # setup
exelyn-babu           # TUI
```

Pin a release when needed:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v2.21.1/install-v2.21.1.sh | bash
```

From source:

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm run setup
npm start
```

Requires Node.js 20+ and Git. Docker, Chromium, Ollama, and Termux:API are optional.

## Update

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
```

Pin a release when needed:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v2.21.1/install-v2.21.1.sh | bash
```

For a source checkout:

```bash
npm run update
```

## First run

`exelyn-babu --plain` opens the setup wizard. It fetches the provider's live model catalog, puts free models first, marks tool-capable models, and stores the key in the local vault instead of `.env`.

Inside the TUI, use `/setup` to switch providers, `/model` to change models, and `/help` for the full command list.

## Providers

NVIDIA NIM, Groq, OpenRouter, Google Gemini, Mistral, Cerebras, Hugging Face, OpenAI, Ollama, and any OpenAI-compatible server share the same loop. Free models are selected first; paid models require an explicit opt-in.

OpenRouter and Hugging Face support one-click OAuth: `/auth openrouter` or `/auth huggingface` opens the provider consent page, returns to a local callback, and activates the best free model automatically. End users do not need to create an OAuth app or paste a client secret; approve the request and continue. Tokens and API keys are encrypted at rest in the local vault.

GitHub Models was retired on 30 July 2026, so it is shown as unavailable. See [`docs/oauth-providers.md`](./docs/oauth-providers.md) for exact callback URLs and OAuth app setup. See [`.env.example`](./.env.example) for every provider and variable.

## Commands that matter

| Command | What it gives you |
| --- | --- |
| `/replay <id> [step N or fork N]` | Inspect a run, jump to a step, or fork a new job from a checkpoint |
| `/delegate` · `/kanban` · `/cron` · `/batch` | Durable background work with steering, review, and bounded concurrency |
| `/budget` | Hard limits on tokens, cost, time, commands, and tool calls |
| `/evolution` | Live autonomic state, queue, changelog, trust kernel, freeze, and red-zone approvals |
| `/hyper` | Adaptive route, shadow/swarm metrics, staging cache, and A2A/MCP discovery |
| `/tests` | Impact-aware test selection with the exact command preview |
| `/benchmark` | Release gate for pass rate, latency, and token regressions |
| `/provider` · `/model` | Live catalog, free models first, local key vault |
| `/help` | Full command reference |

## Community automation

Set `TELEGRAM_GROUP_ID` and run the idempotent forum bootstrapper once:

```bash
npm run telegram:bootstrap
```

Topic IDs are stored in `telegram_topics.json`. Seed the initial guides with:

```bash
npm run telegram:seed
```

New members are welcomed in **👋 Kenalan**, and the bot only answers group messages in **❓ Tanya Jawab**. Publish a message to any topic with:

```bash
npm run telegram:publish -- tanya_jawab "Halo komunitas"
```

## Release showcase

The X showcase pipeline turns real feature demos into daily proof posts. It scans the feature backlog, runs the live command, captures a screenshot, and posts one item per day with a repository reply. See `scripts/x_auto_showcase/README.md`.

## Security

- Keys live in `~/.exelyn/providers.json` with mode `0600`; environment variables remain a fallback.
- Secrets are redacted from logs and transcripts.
- Write and command execution can require approval; destructive commands and credential exfiltration are flagged.
- A policy file can deny tools, command patterns, paths, and risk classes. Docker sandboxing is optional.

## Development

```bash
npm install
npm test
bash scripts/build-release.sh
```

Benchmarks and deployment notes live in [`benchmarks/README.md`](./benchmarks/README.md) and [`deploy/README.md`](./deploy/README.md).

## License

MIT. See [LICENSE](./LICENSE).
