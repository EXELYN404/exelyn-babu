<div align="center">

<img src="./assets/banner-tui.svg" alt="EXELYN AGENT — banner TUI" width="472">

# EXELYN BABU

**A terminal-native AI coding agent.**

Plan, build, review, and ship from one full-screen TUI — on desktop, in Termux, or over SSH.

[![Release](https://img.shields.io/github/v/release/EXELYN404/exelyn-babu?style=for-the-badge&logo=github&label=release&color=111111)](https://github.com/EXELYN404/exelyn-babu/releases)
[![Stars](https://img.shields.io/github/stars/EXELYN404/exelyn-babu?style=for-the-badge&logo=github&label=stars&color=111111)](https://github.com/EXELYN404/exelyn-babu/stargazers)
[![Node](https://img.shields.io/badge/node-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-111111?style=for-the-badge)](./LICENSE)

[Install](#install) · [Quick start](#quick-start) · [Features](#features) · [Providers](#providers) · [Commands](#commands) · [Configuration](#configuration) · [Architecture](#architecture) · [Security](#security)

</div>

<p align="center">
  <img src="./assets/tui-preview.png" alt="Exelyn Agent TUI with Axo mascot" width="1100">
</p>
<p align="center"><sub>Full-screen TUI · desktop, SSH, and Termux layouts</sub></p>

## Overview

Exelyn Babu is a coding agent that lives in your terminal. It reads the project, edits files, runs commands, reviews its own changes, and keeps the conversation, tool output, and approval state in a single interface.

It is built for real terminal environments: narrow Termux screens, SSH sessions, tmux, containers, and desktops. Hosted providers and local Ollama models share the same workflow.

## Meet Axo

<p align="center">
  <img src="./assets/axo-mascot-512.png" alt="Axo, the Exelyn terminal companion" width="180">
</p>

Axo is the Exelyn terminal companion. The axolotl's regenerative biology mirrors the runtime's checkpoint, undo/redo, and resumable-job model; the branching gills represent the tools, MCP servers, and workers that can run in parallel.

## Install

### One-line install

Linux, ChromeOS Linux, and Termux:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
exelyn-babu --plain   # run setup
exelyn-babu           # start the TUI
```

The installer selects the right package, installs into `~/.local/share/exelyn-babu`, adds an `exelyn-babu` command to your PATH, and keeps an existing `.env`.

To pin a release instead:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v2.12.0/install-v2.12.0.sh | bash
```

### From source

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm run setup
npm start
```

### Requirements

| Requirement | Notes |
| --- | --- |
| Node.js 20+ | Node 22 LTS recommended |
| Git | Source install, checkpoints, and repository tools |
| UTF-8 terminal with 256 colors | TUI rendering |
| Docker | Optional; used for sandboxed command execution |
| Chromium | Optional; browser automation |
| Ollama | Optional; fully local models |
| Termux:API | Optional; camera, notifications, clipboard, SMS, and location on Android |

## Quick start

Run the setup wizard:

```bash
npm run setup
```

From an installed build:

```bash
exelyn-babu --plain
# then type: setup
```

The wizard tests the connection and lets you pick from the provider's live model catalog. Models tagged **GRATIS** appear first, followed by models that support native tools. Provider and model go to `.env`; API keys go to the local vault at `~/.exelyn/providers.json` with mode `0600`.

Start the agent:

```bash
exelyn-babu
```

Useful checks:

```bash
exelyn-babu --check
exelyn-babu --help
```

## Features

- **Menyelesaikan pekerjaan, bukan hanya menjawab.** Agent menyusun rencana, menjalankan tool, memverifikasi hasil, dan melanjutkan dengan strategi baru saat menemui blocker. Turn panjang tetap dibatasi langkah, budget, dan checkpoint.
- **Skill intelligence.** 723 skill kurasi dari pustaka publik dipilih dengan BM25, trigger task, trigger path, dan filter tool/profile. Prompt hanya memuat ringkasan; `skill_view` dan `invoke_skill` memuat prosedur lengkap, sedangkan `skill_run` menjalankan script pendukung di folder skill dengan approval.
- **Tool discovery yang dapat dipercaya.** `tool_search`, `tool_describe`, dan `tool_call` membuat model menemukan tool yang tepat, melihat skema, dan menjalankan batch dengan validasi argumen wajib.
- **Paralel dan tahan gangguan.** Read-only berjalan paralel; penulisan independen dapat berjalan bersamaan setelah approval. Turn yang terputus dipulihkan dari checkpoint lokal.
- **Memori yang belajar.** Setiap catatan punya sumber, keyakinan, dan masa berlaku. Reviewer mempelajari turn sukses maupun gagal, lalu memperbarui memory atau skill tanpa mengulang kesalahan yang sama.
- **Otonomi dengan kendali.** Job, Kanban, delegasi, cron, dan batch berjalan lokal; hasil, transcript, steering, budget, policy, dan approval tetap terlihat dan dapat dihentikan. Delegasi menerima skema output JSON dan memvalidasi hasil subagent sebelum dikembalikan ke parent.
- **Rencana aktif dan refleksi.** Setiap task non-chat membentuk plan berfase (pahami, kerjakan, verifikasi, laporkan). Plan diperbarui dari hasil tool, direfleksikan setiap beberapa langkah atau saat gagal, dan dipakai kembali setelah resume. Agent tidak hanya mengulang tool; ia mengganti strategi dan mencatat alasan perubahan.
- **Konteks hybrid yang sadar isi.** Workspace dipindai dengan tiga sinyal: path/simbol, isi file, dan indeks semantik. Enam file terbaik dipilih otomatis, snippet tetap dipertahankan saat prompt penuh, dan referensi eksplisit tetap tersedia: `@file:path`, `@file:path:10-40`, `@folder:path`, `@diff`, `@staged`, dan `@url:https://...`. Output tool lama dipangkas, lalu konteks diringkas di batas fase task tanpa kehilangan plan dan bukti.
- **Evidence ledger dan contradiction gate.** Setiap perubahan, verifikasi, dan sumber dicatat sebagai bukti. Jawaban final ditolak jika mengklaim sukses padahal verifikasi terakhir gagal, audit web masih merah, atau ada perubahan setelah verifikasi terakhir.
- **Cepat di terminal nyata.** Cache prompt, watchdog token pertama, fallback provider, pemangkasan output tool, kondensasi bertahap, dan profil model gratis menjaga latensi tetap rendah. Critic berjalan deterministik secara default sehingga tidak menambah panggilan model di setiap turn.
- **Aman secara default.** Approval untuk write/command, analisis risiko untuk perintah destruktif dan eksfiltrasi kredensial, sandbox Docker opsional, policy path/command/tool, redaksi secret, serta audit lokal.
- **Kualitas web yang terverifikasi.** Task web memakai task frame, audit source `web_audit`, audit render Chromium `web_verify` di 390/768/1440 px, dan gate yang menahan jawaban final sampai temuan high diperbaiki. Routing tool di-cache agar tetap cepat.
- **Kualitas yang dapat diukur.** Impact-aware tests, replay/fork, undo/redo, security pack, SBOM, benchmark gate, dan long-horizon benchmark sebelum rilis.
- **Model-agnostic.** Provider hosted, Ollama lokal, dan server OpenAI-compatible memakai alur yang sama.

## Providers

| Provider | Key | Notes |
| --- | --- | --- |
| NVIDIA NIM | `NVIDIA_API_KEY` or `NIM_API_KEY` | Hosted or self-hosted NIM; `NIM_BASE_URL` selects the endpoint |
| Groq | `GROQ_API_KEY` | Free tier; fast tool-capable models |
| OpenRouter | `OPENROUTER_API_KEY` | Free `:free` models; OAuth PKCE supported |
| Google Gemini | `GEMINI_API_KEY` | Free tier; vision-capable models |
| GitHub Models | `GITHUB_TOKEN` | Free rate-limited tier; GitHub CLI or device flow |
| Mistral | `MISTRAL_API_KEY` | Free tier when available |
| Cerebras | `CEREBRAS_API_KEY` | Free tier when available |
| Hugging Face | `HF_TOKEN` | Router and inference models |
| OpenAI | `OPENAI_API_KEY` | Paid models; disabled by default in free-only mode |
| Ollama | — | Local models via `OLLAMA_HOST` and `OLLAMA_PORT` |
| Local OpenAI-compatible | — | LM Studio, vLLM, llama.cpp, or any `/v1/chat/completions` server |
| Custom | `EXELYN_CUSTOM_API_KEY` | Any OpenAI-compatible base URL |

`/setup` and `/provider` are the recommended way to configure a provider. Choose with the arrow keys, then Enter. They fetch the live catalog, show every model with free models first, mark tool-capable models, and keep the selected model stable for the session. Paste a key directly with `/provider add <id> <key>`, or use `/auth <id>` for an official OAuth flow. `/models` lists every model with free models first. `/provider auto` detects environment keys and local servers automatically.

Every selection screen in the TUI uses arrow-key navigation. The command palette is grouped by category, and long lists use Page Up/Page Down. Only free-text inputs such as commit messages, search queries, and API keys are typed.

API keys are stored in the local vault, not in `.env`. Environment variables remain supported as a fallback. The model picker always shows all models from the provider, free models first; `EXELYN_FREE_ONLY` and `EXELYN_ALLOW_PAID` only control automatic fallback selection.

Provider calls are bounded so one slow endpoint cannot stall the whole turn: 20 seconds per request, 30 seconds for the complete fallback chain, and timeouts are not retried. Raise `EXELYN_REQUEST_TIMEOUT_MS` or `EXELYN_FALLBACK_DEADLINE_MS` for slow local models.

Free models automatically use the compact `free` profile. Set `EXELYN_FREE_PROFILE=0` to disable it.

Daily request limits are tracked per provider. OpenRouter defaults to 50 requests per day; override it with `EXELYN_QUOTA_OPENROUTER`, `EXELYN_QUOTA_GROQ`, and similar variables. `0` means unlimited. Check usage with `/quota`.

Minimal `.env`:

```env
AI_PROVIDER=nvidia
NVIDIA_API_KEY=nvapi-...
EXELYN_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
```

Local Ollama:

```env
AI_PROVIDER=ollama
OLLAMA_HOST=localhost
OLLAMA_PORT=11434
OLLAMA_MODEL=qwen2.5:7b
OLLAMA_THINK=0
OLLAMA_NUM_PREDICT=1024
OLLAMA_NUM_CTX=4096
```

On small machines, lower `OLLAMA_NUM_CTX` to `2048` and `OLLAMA_NUM_PREDICT` to `512`. Set `OLLAMA_THINK=0` for models such as Qwen 3 that otherwise spend the whole step budget on reasoning.

API keys are stored in `~/.exelyn/providers.json` (mode `0600`) or read from the environment as a fallback. `.env` is gitignored and credentials are redacted from logs and transcripts.

### NVIDIA NIM and Nemotron

NIM uses the same OpenAI-compatible workflow as every other provider. Point it at NVIDIA's hosted endpoint or at a self-hosted container:

```env
AI_PROVIDER=nvidia
NIM_BASE_URL=https://integrate.api.nvidia.com/v1
NIM_API_KEY=nvapi-...
NIM_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
```

For a local NIM container, use `NIM_BASE_URL=http://127.0.0.1:8000/v1`; the key is optional. `NVIDIA_API_KEY` and `NVIDIA_NIM_BASE_URL` remain supported as aliases. `/setup` tests the endpoint before saving it, and `/models` reads the live catalog from the configured base URL.

Nemotron tool calls are normalized before execution. Missing required arguments, fenced JSON, trailing commas, and common field aliases are repaired once; a malformed call returns a precise repair message instead of ending the turn. Every model request, tool call, diff, and safety decision can be written to a redacted JSONL audit and replayed from a checkpoint.

Safety rails are config-driven in `config/rails.json`: prompt-injection and secret-exfiltration requests are blocked before the model call, and tokens are redacted from final answers. Override the file with `EXELYN_RAILS_CONFIG`.

Deployment and benchmark commands:

```bash
docker compose up --build
bash deploy/brev-setup.sh

node benchmarks/run-nim-benchmark.js \
  --provider nvidia \
  --base-url "$NIM_BASE_URL" \
  --model "$NIM_MODEL" \
  --out benchmarks/results/nim.json
```

See `deploy/README.md` for Brev Launchables, cloud NIM, and self-hosted NIM containers. See `benchmarks/README.md` for the coding fixture and the deterministic protocol smoke test. Run `npm run benchmark:long` for plan adherence, hybrid context recall, boundary compaction, evidence contradictions, and a multi-step loop.

## Commands

Type `/help` for the full command list and shortcuts. The most used commands:

| Command | Purpose |
| --- | --- |
| `/status` | Provider, model, memory, project, and session status |
| `/sessions` · `/recall` | List sessions, search history, or resume from a digest |
| `/project` | Create, select, or inspect projects |
| `/build` · `/fix` · `/research` | Run a focused workflow |
| `/plan` | Plan first without executing tools |
| `/todos` | Show the agent task list |
| `/approvals` | Control write and command approval |
| `/rollback` · `/undo` | Restore checkpoints, a turn, or a job checkpoint |
| `/replay <id> [step N|fork N]` | Inspect a trace/job timeline, jump to a step, or fork it |
| `/budget` | Inspect or set token, cost, time, command, and tool-call limits |
| `/tests` | Plan or run impact-aware tests |
| `/blackboard` | Contract-based local task board and reviewer |
| `/benchmark` | Run the fixed suite, compare runs, and check the release gate |
| `/policy` | Inspect policy rules, run a check, or open the audit log |
| `/context` · `/compact` | Inspect or reduce the context window |
| `/memory` · `/profile` | Inspect memory, provenance, decay, team bundles, and user preferences |
| `/skills` · `/hub` | List skills; install, update, rollback, or audit marketplace entries |
| `/toolsets` · `/toolsearch` | Inspect and search available tools |
| `/mcp health` | Check MCP server health |
| `/engine` | Start, stop, or inspect the durable autonomy engine |
| `/kanban` | Multi-agent board with dependencies and review |
| `/delegate` | Background subagents with steering and transcripts |
| `/cron` | Cron expressions with timezone and history |
| `/batch` | Local batch runs with bounded concurrency |
| `/trajectory` | Inspect, export, and compress local traces |
| `/setup` · `/provider` · `/model` | Provider Hub, key vault, OAuth, and model selection |
| `/models` | List every model, free models first |
| `/auth <id>` | OAuth device/PKCE flow or automatic GitHub CLI token |
| `/compare <prompt>` | Compare free models by output and latency |
| `/prompt` | Local prompt library with variables |
| `/lsp` · `/browser` · `/index` | Diagnostics, browser automation, symbol index, and semantic search |
| `/ci` · `/security` | Generate CI, watch/autofix runs, and run the security pack |
| `/pr review` · `/pr fix` | Review a pull request or address its findings |
| `/cache` | Inspect or clear tool and prompt caches |
| `/remote-run` | Submit, wait, steer, or cancel a task on a remote daemon |
| `/quota` | Show daily provider usage |
| `/daemon` · `/crew-daemon` | Background task and crew queues |
| `/gateway` | Telegram or WhatsApp gateway control |
| `/doctor` · `/logs` | Environment checks and agent logs |
| `/update` · `/check-update` | Update from Git |

## Durable autonomy

The autonomy engine starts with the TUI. It keeps work in `memory/jobs/`, `memory/kanban/`, and `memory/trajectories/` so a restart does not lose queued or running work.

- `/engine status` shows jobs, workers, schedules, the active goal, and the active loop. `/engine recover` reclaims expired leases.
- `/delegate add <prompt>` creates a durable subagent job. `/delegate run <id>` starts it, `/delegate steer <id> <message>` redirects it, and `/delegate transcript <id>` shows the live transcript.
- `/kanban add <title> | <prompt>` creates a card. Cards wait for dependencies, move through `ready → running → review → done`, accept `/kanban review <id> approve|changes`, and merge their worktree with `/kanban merge <id>`.
- `/cron add <expr> | <task>` accepts standard five- or six-field cron expressions and uses `EXELYN_TIMEZONE` when set.
- `/batch run <file>` runs one prompt per line with bounded concurrency; `/batch text <prompt>` runs a single item; `/batch eval <run> contains=... min=...` checks stored results.
- `/trajectory` stores redacted local traces for inspection, export, and compression.

The same capabilities are available to the model through `engine_*`, `job_*`, `kanban_*`, and `batch_run` tools, so a task can create and supervise its own background work.

Local OpenAI-compatible servers use:

```env
AI_PROVIDER=local
EXELYN_LLM_URL=http://127.0.0.1:1234/v1
EXELYN_LLM_MODEL=local-model
EXELYN_LLM_API_KEY=
EXELYN_LLM_CACHE=1
```

MCP OAuth uses a static token, an environment token, or a token endpoint:

```json
{
  "servers": {
    "hosted-tools": {
      "url": "https://example.com/mcp",
      "oauth": {
        "tokenEnv": "HOSTED_MCP_TOKEN"
      }
    }
  }
}
```

For refresh-token or client-credentials flows, set `tokenUrl`, `clientId`, `clientSecret`, and `refreshToken` (or `scope`) in the same `oauth` object. Tokens are cached until shortly before expiry.

MCP sampling is opt-in per server in `mcp.json`:

```json
{
  "servers": {
    "local-tools": {
      "command": "node",
      "args": ["server.js"],
      "sampling": { "enabled": true, "requireApproval": false, "maxTokens": 1024 }
    }
  }
}
```

## Speed, safety, and quality

These features are local-first and work without a hosted service.

- **Replay and time travel.** `/replay <id>` merges trace, job, and trajectory events into one timeline. `/replay <id> step 4` shows the state up to step 4. `/replay <job-id> fork 4` creates a new job from that checkpoint. `/undo <turn-id>` restores files; `/redo` reapplies them.
- **Budget governor.** Set limits in `.env` or from the TUI with `/budget set tokens=20000 ms=300000 commands=10`. The loop emits a `budget_stop` event, records the reason, and leaves a resumable checkpoint.
- **Impact-aware tests.** `/tests plan` shows changed files, selected tests, and the exact command. `/tests run` executes only that subset. Set `EXELYN_IMPACT_TEST_COMMAND` with a `{files}` placeholder to use a custom runner.
- **Policy engine.** `.exelyn/policy.json` can deny or require approval for tools, command regexes, paths, and risk classes. Every decision is appended to `.exelyn/audit/policy.jsonl`, and approval decisions are handled by the normal TUI or remote approval queue.
- **Memory provenance.** Each durable note records its source, confidence, verification time, and optional expiry. Expired notes are excluded from prompts; `/memory doctor` reports stale, low-confidence, duplicate, and expired entries, and `/memory prune` removes expired entries.
- **Contract blackboard.** `/blackboard add <title> | <prompt> | <criterion1;criterion2>` creates a task. Workers submit output and evidence; `review` only approves when all acceptance checks pass. Tasks can run through the durable delegation engine.
- **Fast turns.** Chat and read-only turns skip the extra judge model call; mutating coding turns still get the independent check. MCP discovery runs in the background after a short 300 ms window instead of blocking every step. Judge results are cached for repeated answers. Old tool output is pruned before condensation, and the critic is deterministic unless explicitly enabled, so normal turns do not pay for an extra model call.
- **Bounded recovery.** Repeated action-gate/protocol blockers stop after two observations, recovery extensions require new evidence, and total recovery is capped (`EXELYN_RECOVERY_MAX_TOTAL`, default 64). A stuck task no longer spends dozens of extra model calls before reporting a blocker.
- **Benchmark gate.** `/benchmark run` stores latency, token, and pass-rate results. `/benchmark baseline` records the current run as the baseline. `npm run benchmark:gate` fails when pass rate drops or latency/token use regresses beyond the configured threshold. `npm run benchmark:long` covers plan adherence, hybrid context, boundary compaction, contradiction detection, and a long loop.

## Configuration

Common environment variables:

| Variable | Description |
| --- | --- |
| `AI_PROVIDER` | Active provider: `nvidia`, `groq`, `openrouter`, `gemini`, `github`, `mistral`, `cerebras`, `huggingface`, `openai`, `ollama`, `local`, or `custom` |
| `EXELYN_MODEL` | Model for the active provider |
| `MODEL_<ROLE>` | Override a role model, for example `MODEL_BUILDER` |
| `EXELYN_FREE_ONLY` | Default `1`; keep provider fallback on free-tier providers |
| `EXELYN_ALLOW_PAID` | Set `1` only when you want paid models and paid fallback |
| `EXELYN_REQUEST_TIMEOUT_MS` | Per-provider request timeout; default `20000` |
| `EXELYN_PROMPT_CACHE` | Set `0` to disable exact prompt-response caching; enabled by default |
| `EXELYN_FIRST_TOKEN_TIMEOUT_MS` | Abort a stream with no first token after this long; default `10000`, `0` disables |
| `EXELYN_PROMPT_CACHE_TTL_MS` | Prompt cache TTL; default `300000` |
| `EXELYN_PROMPT_CACHE_ENTRIES` | Maximum prompt cache entries; default `240` |
| `EXELYN_SEMANTIC_INDEX` | Override the semantic index file path |
| `EXELYN_SEMANTIC_STALE_MS` | Rebuild semantic index after this age; default `900000` |
| `EXELYN_GITHUB_TOKEN` | Optional GitHub token override for CI and PR features |
| `EXELYN_REMOTE_URL` | Default URL for `/remote-run` |
| `EXELYN_PROVIDER_RETRIES` | Retries per provider request; default `2` |
| `EXELYN_FALLBACK_DEADLINE_MS` | Total fallback deadline; default `30000` |
| `EXELYN_JUDGE_TIMEOUT_MS` | Independent final-answer judge timeout; default `4000` |
| `EXELYN_JUDGE_FAST` | Set `0` to always run the judge LLM; by default the judge is skipped when verification already passed |
| `EXELYN_RECOVERY_ATTEMPTS` | Different-strategy attempts per turn before the agent reports a blocker; default `6` |
| `EXELYN_RECOVERY_MIN_STEPS` | Minimum remaining steps after a recovery; the budget is extended below this; default `6` |
| `EXELYN_MAX_CONTEXT_CHARS` | JSON prompt budget; the middle is trimmed while the task, plan, latest observations, and auto context are preserved; default `36000` |
| `EXELYN_HYBRID_CONTEXT` | Set `0` to use lexical context only; semantic and symbol signals are enabled by default |
| `EXELYN_AUTO_CONTEXT_FILES` | Maximum auto-context files; default `6` |
| `EXELYN_REFLECT_EVERY` | Reflect on the active plan every N steps; default `4` |
| `EXELYN_NATIVE_CONTEXT_CHARS` | Native message budget before older turns are replaced with a digest; default `60000` |
| `EXELYN_AUTO_CONTINUE_ROUNDS` | Fresh recovery rounds after an in-loop recovery is exhausted; default `3` |
| `EXELYN_FREE_PROFILE` | Set `0` to disable the compact free-model profile |
| `EXELYN_QUOTA_<PROVIDER>` | Daily request limit; `0` means unlimited |
| `EXELYN_TURN_TIMEOUT_MS` | Turn timeout; `0` disables it |
| `EXELYN_HOME` | Install or data directory for packaged builds |
| `EXELYN_CHROMIUM` | Chromium path for browser tools |
| `EXELYN_LLM_URL` | OpenAI-compatible local server base URL |
| `EXELYN_LLM_MODEL` | Model name sent to the local server |
| `EXELYN_LLM_API_KEY` | Optional bearer token for the local server |
| `EXELYN_LLM_CACHE` | Set `1` to cache deterministic local responses |
| `EXELYN_TIMEZONE` | Timezone for cron schedules; defaults to the system zone |
| `EXELYN_JOBS_DIR` | Override durable job storage |
| `EXELYN_KANBAN_DIR` | Override Kanban storage |
| `EXELYN_TRAJECTORY_DIR` | Override trajectory storage |
| `EXELYN_BATCH_DIR` | Override batch result storage |
| `EXELYN_REPLAY_DIR` | Override replay snapshot storage |
| `EXELYN_BUDGET_TOKENS` | Per-turn token budget |
| `EXELYN_BUDGET_COST` | Per-turn cost budget |
| `EXELYN_BUDGET_MS` | Per-turn wall-time budget |
| `EXELYN_BUDGET_COMMANDS` | Per-turn command budget |
| `EXELYN_BUDGET_TOOL_CALLS` | Per-turn tool-call budget |
| `EXELYN_AUTO_RESUME` | Resume an interrupted turn from its durable checkpoint (default `1`) |
| `EXELYN_MAX_CONTEXT_CHARS` | Prompt cap before head/tail compaction |
| `EXELYN_IMPACT_TEST_COMMAND` | Custom command for impact tests; `{files}` expands to selected tests |
| `EXELYN_IMPACT_TIMEOUT_MS` | Timeout for impact test runs |
| `EXELYN_MEMORY_MAX_AGE_DAYS` | Age before a memory entry is reported stale |
| `EXELYN_BLACKBOARD_DIR` | Override blackboard storage |
| `EXELYN_BENCH_DIR` | Override benchmark storage |
| `EXELYN_BENCH_MAX_AVG_MS` | Benchmark gate latency ceiling |
| `EXELYN_BENCH_MAX_TOKENS` | Benchmark gate token ceiling |
| `EXELYN_BENCH_MAX_REGRESSION_PCT` | Allowed regression against baseline |
| `OLLAMA_THINK` | `0` disables reasoning output for local Ollama models |
| `OLLAMA_NUM_PREDICT` | Output token limit per Ollama request |
| `OLLAMA_NUM_CTX` | Ollama context window |

See `.env.example` for the full list.

## Update

The stable installer always points at the newest release:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
```

To pin a release instead (example: v2.12.0):

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v2.12.0/install-v2.12.0.sh | bash
```

For a Git checkout:

```bash
git pull --ff-only
npm install
```

`npm run update` runs the same source update. Inside the TUI, `/check-update` checks for updates and `/update` applies a source update.

## Uninstall

```bash
rm -rf "${EXELYN_HOME:-$HOME/.local/share/exelyn-babu}"
rm -f "$HOME/.local/bin/exelyn-babu" "${PREFIX:-$HOME/.local}/bin/exelyn-babu"
```

Remove the PATH line from `~/.bashrc` or `~/.zshrc` if it is no longer needed.

## Platform notes

| Platform | Recommended setup |
| --- | --- |
| Android / Termux | One-line installer; use Termux from F-Droid |
| Linux / ChromeOS Linux | One-line installer or source install |
| macOS | Homebrew Node and a modern terminal |
| Windows | PowerShell source install or WSL2 |
| Server / SSH | Source install inside tmux or screen |
| CI / automation | Source install; use `exelyn run` for NDJSON output |

## Architecture

```
main.js              TUI entry point
tui/                 Renderer, input, overlays, commands
agent/               Agent loop, tools, memory, skills, crews
provider/            Provider adapters, routing, catalog, quota
gateway/             Telegram and WhatsApp bridges
memory/              Sessions, checkpoints, notes, traces
scripts/             Installer and release tooling
```

The agent loop is deliberate: observe, plan, act, verify, then continue. Tool calls are bounded, outputs are captured in the transcript, and approvals are resolved inline.

## Security

- API keys are stored in a local vault with `0600` permissions, or read from the environment as a fallback.
- Keys are redacted from logs and transcripts.
- `.env` is gitignored.
- Write and command execution can require approval.
- Command execution can use a Docker sandbox; otherwise it falls back to a scrubbed host process.
- Access policy checks block paths and tools outside the configured workspace.

## Development

```bash
npm install
npm test
```

`npm test` runs the Node test suite. Release archives are built with `bash scripts/build-release.sh`.

## Contributing

Issues and pull requests are welcome. Keep changes focused, include tests for behavior changes, and run the test suite before opening a pull request.

## License

MIT. See [LICENSE](./LICENSE).

## Bahasa Indonesia

Exelyn Babu adalah AI coding agent yang berjalan di terminal. Semua fitur utama — chat, build, fix, research, tool, memory, skills, approval, checkpoint, automation, dan multi-provider — tersedia dari satu TUI.

Instal:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
exelyn-babu --plain   # jalankan setup
exelyn-babu           # buka TUI
```

Di dalam TUI, gunakan `/setup` untuk memilih provider dan model. Model gratis ditampilkan paling atas. Ketik `/help` untuk daftar perintah.
