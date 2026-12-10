<div align="center">

<img src="./assets/banner.svg" alt="EXELYN AGENT" width="472">

# EXELYN BABU

**The terminal agent that remembers how to do the job.**

A full-screen AI coding agent for Termux, Linux, macOS, Windows, and any box you can SSH into.

**133 tools · 20 toolsets · 528 skills · 661 capabilities · browser automation · vision · checkpoints · zero Electron**

[![Release](https://img.shields.io/github/v/release/EXELYN404/exelyn-babu?style=for-the-badge&logo=github&label=release&color=111111)](https://github.com/EXELYN404/exelyn-babu/releases)
[![Stars](https://img.shields.io/github/stars/EXELYN404/exelyn-babu?style=for-the-badge&logo=github&label=stars&color=111111)](https://github.com/EXELYN404/exelyn-babu/stargazers)
[![Forks](https://img.shields.io/github/forks/EXELYN404/exelyn-babu?style=for-the-badge&logo=github&label=forks&color=111111)](https://github.com/EXELYN404/exelyn-babu/forks)
[![Node](https://img.shields.io/badge/node-18%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-111111?style=for-the-badge)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Termux%20%7C%20Linux%20%7C%20macOS%20%7C%20Windows-111111?style=for-the-badge)](#platform-notes)

[Install](#install) · [Update](#update) · [See it in action](#see-it-in-action) · [Features](#automatic-agent-capabilities) · [Commands](#command-deck) · [Architecture](#architecture) · [Security](#security-model) · [Contributing](#contributing)

</div>

> Most agents assume a laptop. Exelyn Babu assumes you might be on a bus, in Termux, with a 40-column terminal — and still gives you the same agent.

Exelyn Babu is a terminal-native coding agent: a responsive full-screen TUI wrapped around a tool-using loop. Project context, memory, skills, approvals, checkpoints, and live tool output stay in one frame. No browser tab, no Electron shell, no second machine required.

Every capability is reachable from the TUI: chat, build, fix, research, automation, crew, RAG, memory, daemons, gateways, plugins, and Termux:API tools. It works with hosted models or a local Ollama instance, and the same commands work on a phone, a laptop, and a server over SSH.

<p align="center">
  <img src="./assets/tui-preview.png" alt="EXELYN BABU TUI running in a macOS-style terminal" width="1100">
</p>
<p align="center"><sub>TUI preview · macOS-style terminal · 160×42</sub></p>


### Why developers keep it open

- **One frame, zero context switching.** Provider, model, session, project, memory, tool progress, and approval state live in the same screen.
- **Real tools, not a chat bubble.** Read, write, edit, run, browse, screenshot, search, remember, schedule, and delegate — with a diff you can approve hunk by hunk.
- **Undo that works.** Every write/edit creates a checkpoint. `/undo` restores the last turn; `/rollback` restores any checkpoint.
- **Runs where you are.** Termux, Linux, macOS, native Windows, WSL2, SSH, tmux, containers, and VS Code terminals.
- **Bring your own model.** NVIDIA NIM, Groq, OpenRouter, Gemini, OpenAI, or local Ollama. Switch from the TUI without restarting.
- **It compounds.** Skills, project maps, memory, traces, and reusable agents make the next task cheaper than the last.

## Install

### One-line install (Linux, ChromeOS Linux, Termux)

The installer detects Termux, downloads the matching tarball, installs into `~/.local/share/exelyn-babu`, adds an `exelyn-babu` command to your PATH, and reuses an existing `.env` when it finds one.

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
exelyn-babu --plain   # type: setup
exelyn-babu           # full-screen TUI
```

`releases/latest/download/install.sh` is the stable installer alias. Every new release publishes this alias again, so the command above always installs the newest version without editing the README. To pin a specific version:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v1.7.5/install-v1.7.5.sh | bash
```

No `npm install`, no build step. Node.js 18+ is required.

> **Already installed?** Update with the same stable command. It replaces the app files and keeps your existing `.env`:
>
> ```bash
> curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
> ```

### From source (Linux, macOS, Windows, WSL2)

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm run setup
npm start
```

### Installation matrix

| Target | Recommended path | Notes |
| --- | --- | --- |
| Android / Termux | One-line installer, or the Termux block below | Use Termux from **F-Droid**, not the old Play Store build |
| Linux / ChromeOS Linux | One-line installer | The installer selects `exelyn-babu-linux.tar.gz` |
| macOS | Source install with Homebrew Node | Terminal.app, iTerm2, Ghostty, Kitty, WezTerm |
| Windows | Native PowerShell source install, or WSL2 | WSL2 gives the closest Linux experience |
| Server / SSH | Source install | Run inside tmux or screen for long tasks |
| CI / automation | Source install + `exelyn run` | Streams NDJSON and returns a non-zero exit code on failure |

### Android — Termux

Use Termux from **F-Droid**, not the old Play Store build.

```bash
pkg update && pkg install -y nodejs-lts git curl
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
exelyn-babu --plain   # type: setup
exelyn-babu
```

The installer selects `exelyn-babu-termux.tar.gz`, installs into `~/.local/share/exelyn-babu`, and writes the command to `$PREFIX/bin`. No `npm install` on the phone.

Optional phone tools: install `termux-api` and the **Termux:API** app from F-Droid. Without it, the TUI still works; only camera, notification, TTS, clipboard, SMS, and location tools stay inactive.

### Linux

Install Node.js 18+ (20 LTS recommended) and Git with your package manager, or use nvm:

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.nvm/nvm.sh
nvm install --lts
```

Then use the one-line installer, or the source install above.

### macOS

```bash
brew install node git
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm run setup
npm start
```

### Windows — PowerShell

```powershell
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Git.Git -e
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
Copy-Item .env.example .env
npm run setup
npm start
```

Do not run `install.sh` on native Windows; it targets Linux and Termux. For the closest Linux experience, use WSL2.

### Windows — WSL2

```powershell
wsl --install -d Ubuntu
```

Inside Ubuntu:

```bash
sudo apt update && sudo apt install -y git curl
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.nvm/nvm.sh
nvm install --lts
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm run setup
npm start
```

### First run and provider setup

The setup wizard writes `.env`, tests the provider, and stores your model choice:

```bash
npm run setup
```

Or, from an installed binary:

```bash
exelyn-babu --plain
# type: setup
```

Minimal `.env` for NVIDIA NIM:

```env
AI_PROVIDER=nvidia
NVIDIA_API_KEY=nvapi-...
EXELYN_MODEL=exelyn-auto/free
```

Minimal `.env` for local Ollama:

```env
AI_PROVIDER=ollama
OLLAMA_HOST=localhost
OLLAMA_PORT=11434
OLLAMA_MODEL=qwen2.5:7b
```

Free-tier keys are available from Groq, NVIDIA NIM, OpenRouter, and Google Gemini. OpenAI is supported as a paid provider. API keys are read from the environment; `.env` is gitignored and transcripts are redacted.

Verify the install without starting the TUI:

```bash
exelyn-babu --check
exelyn-babu --help
```

## Update

The stable installer always points at the newest release:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
```

To pin a release instead (example: v1.7.5):

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v1.7.5/install-v1.7.5.sh | bash
```

For a git source checkout, update in place:

```bash
git pull --ff-only
npm install
```

`npm run update` runs the same source update. Inside the TUI, `/check-update` checks and `/update` applies the source update. Tarball installs should use the installer command above.

## Uninstall

```bash
rm -rf "${EXELYN_HOME:-$HOME/.local/share/exelyn-babu}"
rm -f "$HOME/.local/bin/exelyn-babu" "${PREFIX:-$HOME/.local}/bin/exelyn-babu"
```

Remove the PATH line added to `~/.bashrc` or `~/.zshrc` if you no longer need it.

### Requirements

| Requirement | Why |
| --- | --- |
| Node.js 18+ | Runtime. Node 20 LTS is recommended. |
| npm | Dependency install and setup. |
| Git | Source install, checkpoints, worktrees, and repository tools. |
| UTF-8 terminal with 256 colors | TUI rendering. |
| Docker (optional) | Sandboxed command execution. Falls back to a scrubbed host process. |
| Chromium + `playwright-core` (optional) | Browser automation tools. Set `EXELYN_CHROMIUM` if needed. |
| `termux-api` (optional) | Camera, notification, TTS, clipboard, SMS, and location on Android. |
| Ollama (optional) | Fully local models. |

## See it in action

The preview above is the 160×42 layout: a fixed banner, a two-line status header, a 28-column sidebar, and one transcript rail. Only the conversation moves.

| Region | What it tells you |
| --- | --- |
| Header | Provider, model, context percentage, clock, session, memory, message count |
| Sidebar | Session, mode, project roots, approval mode, plan state, plugins, Termux tools, daemon |
| `› You` | Your message, timestamped |
| `◆ Exelyn Babu` | Assistant answer with provider, model, and timestamp footer |
| `✓ list_files …` | Collapsed tool card; `Ctrl+O` expands the output |
| `△ approval` | Inline diff/tool approval card; the action dock waits below the transcript |
| `╭─ message ─╮` | The only input; `Alt+Enter` inserts a newline |
| Bottom rail | `^K` palette, `^T` mode, `^O` tool, `/help`, live memory/skills/context |
| Queue | Type while the agent works to queue the next turn; `Ctrl+Enter` interrupts and redirects |

### The loop behind the frame

| Step | Action | What happens |
| --- | --- | --- |
| 1 | `/plan-mode on` | The agent reads files and returns a numbered plan card. Approve it from the dock to start the build. |
| 2 | `Enter` in the approval dock | Only selected hunks are written. `Space` toggles a hunk, `a` selects all, `r` rejects. The transcript stays scrollable. |
| 3 | `Ctrl+O` | Expands the last tool card instead of leaving a wall of output in the transcript. |
| 4 | `/undo` | Restores every file changed by the last turn from its checkpoint. |
| 5 | `/rollback` | Lists older checkpoints and restores one by index. |
| 6 | `/schedule add setiap senin 09:00 \| cek dependency dan buat laporan #slack` | Persists a recurring job in `memory/schedule.json` and reports the result in the TUI. |

Tool output stays collapsed by default. `Ctrl+O` expands or collapses the last tool card. Approvals render as normal transcript cards with a compact action dock above the composer, so no modal covers the conversation. Guardrail, judge, todo-gate, verification, LSP diagnostic, and skill-update events stay in trace logs and are not shown to the user. Code fences keep the original TUI style.

Core keys: `Ctrl+K` command palette, `Ctrl+T` Chat/Crew, `Ctrl+L` clear view, `Alt+Enter` newline, `PgUp`/`PgDn`, mouse wheel, or `Up`/`Down` while the input is empty to scroll the transcript; `Alt+Up`/`Alt+Down` for line scrolling, `Esc` close panel.

On Termux/Android, mouse tracking stays off by default so the soft keyboard keeps focus; use `Up`/`Down` while the input is empty, or `PgUp`/`PgDn`, for scrolling. Set `EXELYN_MOUSE=1` to force mouse-wheel tracking, or `EXELYN_MOUSE=0` to disable it everywhere.

## 661 capabilities, loaded on demand

Exelyn now ships **661 capabilities**: 133 native tools and 528 imported skills. They are indexed by a capability router, not dumped into every prompt.

- **Capability catalog.** `agent/capabilities.js` indexes every tool and skill with kind, toolset, risk, source, and token cost.
- **Tool router.** `agent/tool_router.js` ranks candidates for the request, always keeps a small essential set, and loads at most 28 schemas / ~12k tokens by default. Override with `EXELYN_TOOL_BUDGET` and `EXELYN_TOOL_TOKEN_BUDGET`.
- **`tool_search` meta-tool.** If the model cannot see the right tool, it searches the catalog; discovered tools become available on the next step.
- **Profiles.** `full`, `coder`, `reviewer`, `researcher`, `data`, `ops`, and `creator` narrow the candidate set without removing features.
- **Skills stay progressive.** Only a compact index and the top relevant skills enter the prompt; full bodies load through `skill_view`.

```text
/capabilities                     # counts, profiles, catalog
/capabilities search docker       # search tools + skills
/capabilities profile coder       # switch the active profile
/toolsearch kubernetes deploy     # search executable tools only
```

From the shell:

```bash
node main.js capabilities
node main.js capabilities search "review pull request"
node main.js toolsearch "telegram photo"
```

## Imported skill packs

`skills/packs/` contains 528 skills from public Agent Skills repositories:

| Pack | Skills | Source | License |
| --- | ---: | --- | --- |
| `alirezarezvani` | 406 | [alirezarezvani/claude-skills](https://github.com/alirezarezvani/claude-skills) | MIT |
| `extensions` | 93 | upstream MIT pack | MIT |
| `anthropic` | 14 | [anthropics/skills](https://github.com/anthropics/skills) | Apache-2.0 |
| `superpowers` | 15 | [obra/superpowers](https://github.com/obra/superpowers) | MIT |

The agent preloads the most relevant skills plus `verification-before-completion`, so the workflow is used even when the model does not call `skill_view` first. Full skill text remains available through `skill_view`; `/skills` lists installed skills and `/hub` shows the catalog.

Each pack keeps its upstream license and commit in `PACK.json` and `ATTRIBUTION.md`. Upstream hooks and marketplace manifests are excluded. Support scripts are present for skills that need them and only run through an approved tool call.

## Automatic agent capabilities

These run by default; no feature flag is needed to turn them on.

- **Native tool calls.** Every supported provider adapter exposes `chat()` with native tools: OpenAI, Groq, OpenRouter, Gemini, NVIDIA, and Ollama. EXELYN tries native first and falls back to the JSON action protocol when a provider rejects tools.
- **LSP diagnostics.** After a successful file edit, EXELYN detects an installed language server (`typescript-language-server`, `pyright-langserver`/`pylsp`, `gopls`, `rust-analyzer`, `clangd`, `lua-language-server`), asks for diagnostics, and blocks a final answer while severity-1 errors remain. Missing servers are skipped automatically.
- **Judge model.** A checker role reviews the task, tool steps, observations, and final answer. A rejected answer goes back to the worker with the missing evidence. Chat-only turns skip the judge.
- **Sandbox.** `run_command` and `run_script` automatically use Docker when the daemon is reachable and fall back to a scrubbed process environment otherwise. The host workspace is mounted at `/workspace` in Docker mode.
- **Parallel worktree subagents.** `delegate_parallel` (or `delegate_task` with a `tasks` array) creates one git worktree per independent task, runs the subagents concurrently, commits each worktree, merges successful branches, and cleans the worktrees. Non-git workspaces fall back to sequential execution.
- **Dynamic MCP tools.** Once `mcp.json` exists, each MCP tool is registered as `mcp__<server>__<tool>` and appears directly in the agent tool list. `mcp_list`, `mcp_health`, and `mcp_call` remain as manual escape hatches.

### Diff review, plan mode, and undo

- **Hunk-level diff review.** In `Persetujuan Manual`, every write/edit/append/prepend adds a diff card to the transcript and a compact dock above the composer. Use `Up`/`Down` to move between hunks, `Space` to toggle a hunk, `a` to select all, `r` to reject, and `Enter` to apply only the selected hunks. The conversation remains visible and scrollable while the agent waits.
- **Plan mode.** `/plan-mode on` makes the agent read-only first. It returns a numbered plan as an inline card, with a dock to approve the build or reject it. `/plan-mode off` restores normal execution.
- **Turn undo.** `/undo` (alias `/revert`) restores every file changed by the last turn from the automatic checkpoint, without touching files from earlier turns.

### Code intelligence

- `repo_map` indexes files, symbols, imports, and references; the agent gets a compact repo map in its prompt automatically.
- `search_symbols`, `find_references`, and `impact_analysis` answer code-navigation questions without reading the whole tree.
- The `code` toolset is enabled by default.

### Headless, traces, and sharing

```bash
exelyn run "fix the failing test" --json --approval auto --max-steps 24
exelyn run "review this repo" --remote http://127.0.0.1:4096
exelyn serve --port 4096 --host 127.0.0.1
exelyn trace list
exelyn eval <trace-id>
exelyn replay <trace-id>
exelyn share <trace-id>
```

`run` streams NDJSON events and returns a non-zero exit code on failure, so it works in CI. `serve` exposes `/health`, `/api/run` (JSON or `?stream=1` NDJSON), `/api/channels/:channel`, and read-only `/share/:id` pages. Set `EXELYN_SERVER_TOKEN` before binding to a non-loopback host.

### Browser, vision, and channels

- **Browser automation.** `browser_open`, `browser_click`, `browser_type`, `browser_press`, `browser_wait`, `browser_screenshot`, `browser_console`, `browser_network`, `browser_assert`, and `browser_close` drive Chromium through `playwright-core`. Set `EXELYN_CHROMIUM` if Chromium is not in a standard path.
- **Vision.** `/image <path> [prompt]` or the `read_image` tool sends a screenshot to a vision-capable provider and returns a description or OCR.
- **Channels.** Discord, Slack, and Telegram webhooks can receive results with `channel_send` or scheduled jobs. Inbound messages are accepted at `POST /api/channels/:channel` on the remote server.
- **Phone camera to Telegram.** `photo_to_telegram` captures from the rear/front camera and sends the photo through the configured Telegram bot in one call. `telegram_photo` sends an existing local file. Both report the real path and delivery result, or fail with the actual Termux/Telegram error.

### Custom agents

Create `.exelyn/agents/<name>.md` with frontmatter:

```markdown
---
name: reviewer
description: Review diff and regressions
tools: [read_file, git_diff, repo_map]
---
You are a senior reviewer. Report blockers first.
```

Then use `@reviewer review the current diff` in the TUI, `/agents` to list profiles, or `delegate_task` with `{"agent":"reviewer","task":"..."}`. Two examples ship in `.exelyn/agents/`.

### Natural-language schedules

```text
/schedule add setiap senin 09:00 | cek dependency dan buat laporan #slack
/schedule add setiap 30 menit | cek service health
/schedule
/schedule remove <id>
```

Schedules persist in `memory/schedule.json`. The TUI starts the scheduler automatically and reports each completed job in the transcript. Add a channel name to forward the result to Discord, Slack, or Telegram.

### GitHub Actions

`.github/actions/exelyn/action.yml` runs the headless agent in a workflow. The example `.github/workflows/exelyn.yml` is a manual `workflow_dispatch` job; add provider keys as repository secrets.

### Global speed

- Task kecil memakai **15 tool inti** dan prompt system ringkas; task besar memakai router yang memilih maksimal 28 schema, bukan seluruh katalog 661 capability.
- Tool read-only yang independen dalam satu respons native dijalankan **paralel**, bukan satu per satu.
- Riwayat native dipangkas dan output tool dibatasi supaya context tidak membengkak di task panjang.
- LSP dijalankan sekali saat gate final, bukan setelah setiap edit.
- Command timeout adaptif dan process group kill mencegah hang.
- Judge hanya berjalan untuk task dengan minimal 2 langkah tool.

### Thinking in the TUI

Thinking blocks are always visible by default and do not need `/thinking`. If the provider does not expose a reasoning field, EXELYN emits step progress (`Menganalisis permintaan...`, `Meninjau hasil tool...`) and shows any pre-tool explanation from the model as a `Thought` block. `/thinking off` is only an optional hide toggle.

### Fast path for small tasks

- Task satu file / pendek otomatis dibatasi 24 langkah; task besar 48 langkah.
- Jika tool terakhir gagal pada task perbaikan/build, final diblokir sampai agent memperbaiki dan menjalankan ulang. Loop menambah 12 langkah (maksimal 2 ronde) alih-alih berhenti di batas awal.
- Command timeout adaptif: `termux-*` 8 detik, command biasa 30 detik, build/test/install sampai 120 detik.
- Proses dijalankan di process group sendiri, jadi command yang menggantung ikut dibunuh.
- Dua timeout `run_command`/`run_script` berturut-turut langsung hard-stop, bukan menunggu 120 detik lagi.
- Judge dilewati untuk task dengan kurang dari 2 langkah tool; timeout judge 20 detik.

### Approval modes

Type `/mode` to open a three-choice picker:

| Pilihan | Perilaku |
|---|---|
| **Otomatis** | Tool tulis/eksekusi disetujui otomatis; sandbox tetap aktif. |
| **Akses Penuh** | Agent mendapat akses host penuh: tanpa sandbox, environment penuh, dan path absolut di luar project. |
| **Persetujuan Manual** | Setiap tool tulis/eksekusi meminta persetujuan. |

Shortcut langsung: `/mode auto`, `/mode full`, `/mode manual`. `/mode bebas` tetap diterima sebagai alias lama. `/approvals` adalah alias untuk mode yang sama.

### Automatic features

Core features are active by default and do not need slash commands:

- Thinking / Thought blocks
- native tool calls
- tool cards and tool results
- LSP diagnostics and LSP final gate
- judge (internal, trace-only)
- todo gate (internal, trace-only)
- auto skills (internal, trace-only)
- sandbox auto-selection

Write/exec approval remains a safety gate. Use `/approvals on` only if you intentionally want automatic approval. Internal safety signals are still logged to the trace, but they no longer interrupt or appear in the TUI.

```text
EXELYN_JUDGE_MODEL=...    # separate checker model
EXELYN_JUDGE_TIMEOUT_MS=... # checker timeout
EXELYN_TURN_TIMEOUT_MS=900000 # batas satu turn TUI; 0 = nonaktif
EXELYN_AUTO_CONTINUE_ROUNDS=2 # lanjut otomatis setelah blocker/budget
EXELYN_RECOVERY_ROUNDS=4     # ronde perpanjangan budget internal
EXELYN_RECOVERY_STEPS=24     # langkah tambahan per ronde
EXELYN_SANDBOX=off        # force host process execution
EXELYN_SANDBOX_IMAGE=...  # Docker image for command execution
EXELYN_MCP_CONFIG=...     # alternate mcp.json
```

## MCP

Exelyn connects to MCP servers over **stdio** and **HTTP/SSE**. The config supports `command`/`args` for local servers and `url`/`headers` for hosted servers, plus `enabled`, `allowTools`, `readOnly`, `readOnlyTools`, and `timeout`.

```bash
cp mcp.json.example mcp.json
# edit mcp.json; ${ENV_VAR} is expanded from the environment
/mcp                 # list tools exposed by configured servers
/mcp health          # transport, latency, tool count, errors
/mcp catalog         # curated server catalog
```

MCP tools are registered automatically as `mcp__<server>__<tool>` after the config is loaded. The agent also keeps fallback tools:

- `mcp_list` — list every configured server and tool
- `mcp_health` — check transport, latency, and tool count
- `mcp_call` — call `{server, tool, args}`; this needs approval because it can execute external actions

Safe defaults: start with `readOnly: true`, an explicit `allowTools` list, and a scoped token. `readOnly` blocks tools that are not marked `readOnlyHint` and not named like a read operation. `mcp.json` is ignored by git because it may contain credentials. Only `mcp.json.example` and `mcp.catalog.json` are tracked.

Curated starting points: GitHub MCP, Context7, Playwright MCP, Serena, Chrome DevTools, Exa, Firecrawl, Supabase, Notion, AWS, and Docker MCP Gateway. See `mcp.catalog.json` for transport, auth, priority, and token-cost notes.

## Thinking and chat renderer

The transcript now follows the OpenCode chat layout for content, without changing the rest of the TUI shell:

- **Thinking block.** Provider reasoning (`reasoning_content` / `reasoning` / `thinking`) and JSON `thought` fields render as a muted, left-border block. Streaming shows `Thinking`; completed shows `Thought` plus duration. `/thinking on|off` toggles the block.
- **Code blocks.** Fenced code gets a language header, syntax colors, diff colors, wrapping, and a clean closing rule.
- **Markdown.** Tables render as grid tables; task lists use `☐` / `☑`; headings, quotes, links, and inline code keep their styling.
- **Ordering.** The assistant answer stays below thinking and tool cards, so the transcript reads top-to-bottom like a real agent trace.
- **Auto-compaction.** Before a turn, context above 80% is compacted automatically; `/compact` remains available manually.

## Chat vs work routing

A greeting or ordinary short message must not enter the tool loop. Before the agent loop starts, Exelyn checks whether the message is simple conversation. Simple messages go to a direct answer path with **no tools, no todo list, and no project audit**. Task messages keep the full TODO and verification gates.

This prevents a stale todo from an earlier task from trapping a new greeting like “halo exel”.

## Agent loop

The loop follows the same pattern used by Hermes, OpenCode, Codex, and Claude Code: observe, plan, act, verify, then continue. It is not a single model call.

- **TODO gate.** The agent may not return a final answer while its todo list still has `pending` or `in_progress` items. It gets the unfinished list back and must continue or mark a real blocker.
- **Coding completion gate.** For coding tasks, a final answer is rejected until the agent has edited a code file, run a verification command after that edit, and the changed file passes a syntax check. Audit-only turns cannot finish a coding task.
- **Verification gate.** Set `EXELYN_VERIFY_COMMAND` to a deterministic check such as `npm test` or `bash scripts/check.sh`. The final answer is rejected until that command exits 0. Output is fed back into the loop. Project commands are also detected from `package.json`, `pytest.ini`, `pyproject.toml`, and `Makefile` and shown in the coding context.
- **Bounded persistence.** The default budget is 48 steps, configurable up to 80 with `EXELYN_MAX_STEPS`. If work is still unfinished, the loop extends itself up to 4 recovery rounds of 24 steps (hard cap 200) instead of asking the user to type `lanjut`.
- **Repeat recovery.** Repeating the same tool and arguments returns the previous result and asks the model to change strategy. Read-only tools may be retried after an edit so the agent can inspect its own change. A hanging command is blocked for that exact call, not turned into a turn-ending hard stop; the agent must fix the code and rerun it after editing.
- **Compaction and checkpoints.** Context is capped, old observations are trimmed, and file writes create checkpoints.

Useful environment variables:

```bash
EXELYN_MAX_STEPS=48
EXELYN_VERIFY_COMMAND="npm test"
EXELYN_VERIFY_TIMEOUT_MS=180000
EXELYN_RECOVERY_ROUNDS=4
EXELYN_RECOVERY_STEPS=24
EXELYN_AUTO_CONTINUE_ROUNDS=2
EXELYN_REPEAT_HARD_STOP=1   # opt in to hard stop on repeats
```

## Why Exelyn

| | |
| --- | --- |
| **One frame, zero context switching** | Provider, model, session, project, memory, tool progress, and approval state live in the same screen. Agent logs are captured so they never break the frame. |
| **Projects, not just a cwd** | A project can span several folders. Write `@web/src/auth.ts` and the agent knows which root you mean. The active project flows through tools, prompt, sidebar, and `/status`. |
| **Skills that compound** | The Skills Hub ships with curated playbooks. After a successful multi-tool task, `autoCreate()` writes a reusable `task-*` skill. Only the skill index enters the prompt; full content loads on demand. |
| **Guardrails, not hope** | A failed tool call becomes an observation, not a dead end. Repeated identical calls are steered, then stopped with a blocker report that lists what was tried. Repeated failures stay recoverable unless you opt into `EXELYN_FAILURE_HARD_STOP=1`. Every write/edit creates a checkpoint you can restore with `/rollback`. |
| **Fast where it matters** | Read-tool results and prompt fragments are cached with TTLs. Write/exec invalidates the cache automatically. Native tool calls work automatically with NVIDIA and Ollama; native schemas only advertise each tool's real arguments. |
| **Any model, one interface** | NVIDIA NIM, Groq, OpenRouter, Gemini, OpenAI, or local Ollama. Switch provider or model from the TUI without restarting. `exelyn-auto/free` walks a fallback chain when a model rate-limits or times out. |
| **Crew when you need it** | PM, Architect, Researcher, Builder, and QA can work in one session, or in the background through the crew daemon. |
| **Actually portable** | Termux, Linux, macOS, native Windows, WSL2, SSH, tmux, containers, and VS Code terminals. Same TUI, same commands, same memory format. |

### Projects

```text
/project new exelyn ~/work/exelyn
/project add web ~/work/exelyn-web
read @web/src/auth.ts
```

The first folder is the default root for ordinary relative paths. Use `@folder/path` to target any folder in the active project. From the shell:

```bash
node main.js --project exelyn
```

### Skills Hub

```text
/hub search debugging
/hub install systematic-debugging
/skills
```

Skills live in `skills/<slug>/SKILL.md` and `skills/packs/<pack>/<category>/<slug>/SKILL.md` with YAML frontmatter. Bundles group related skills; `skills/hub.json` is the catalog. Installed skills are plain Markdown you can inspect before use. `/capabilities` shows the full 660-capability catalog.

### Guardrails and cache

```text
/guardrails   # repeat steering, failure hard-stop, last-turn stats
/cache        # hit/miss stats
/cache clear  # empty the tool and prompt cache
```

Writes and executions are approval-gated by default. Use `/approvals on|off|status` when you deliberately want a faster loop.

## Command deck

Type `/help` for every command and shortcut. The command palette reads from the same registry. The TUI opens a fresh session on every launch; old conversations stay under `/sessions`. Use `--resume` or `EXELYN_RESUME=1` to continue the most recent one.

| Command | What it does |
| --- | --- |
| `/status` | Provider, model, memory, project, daemon, gateways, session |
| `/sessions` | List and switch persistent sessions |
| `/project` | `new`, `use`, `add`, `remove`, `delete`, `info` |
| `/skills` · `/skill` | List, read, install, or remove procedural skills |
| `/hub` | Search and install from the Skills Hub |
| `/toolsets` · `/toolset` | Inspect and toggle dynamic tool groups |
| `/capabilities` | Catalog counts, profiles, and capability search |
| `/toolsearch` | Search executable tools by task |
| `/mcp health` · `/mcp catalog` | MCP health and curated server catalog |
| `/cache` · `/guardrails` | Inspect or clear runtime safety/cache state |
| `/crew` | Run the multi-agent team on a task |
| `/build` · `/fix` · `/research` · `/automate` | Force a specific pipeline |
| `/plan` | Plan first, no tool execution |
| `/todos` | Agent task list |
| `/context` · `/compact` | Inspect or shrink the context window |
| `/rollback` | List or restore file checkpoints |
| `/approvals` | Control automatic approval for write/exec |
| `/learn` · `/docs` | Add PDFs/TXT to RAG and inspect the knowledge base |
| `/memory` · `/profile` | Short-term, long-term, skills, and user profile |
| `/daemon` · `/crew-daemon` | Background task and crew queues |
| `/gateway` | Telegram or WhatsApp gateway control |
| `/setup` · `/provider` · `/model` | Reconfigure without leaving the TUI |
| `/quota` | Daily provider request quota and remaining allowance |
| `/doctor` · `/logs` | Environment checks and captured agent logs |
| `/update` · `/check-update` | Update from Git |
| `/autonomy` | Autonomous suite: watchdog, supervisor, routines, janitor, incidents, local model |
| `/jobs` | Autonomy job history and last reports |
| `/undo` · `/revert` · `/redo` | Restore a turn, then reapply the undone files |
| `/fork [n]` | Fork this session at message `n` into a new branch |
| `/plan-mode` | Read-only planning, then approve before build |
| `/agents` | List custom agents from `.exelyn/agents` |
| `/image` | Analyze an image or screenshot |
| `/schedule` | Natural-language scheduled jobs |
| `/channels` | Discord/Slack/Telegram webhook status |
| `/share` · `/trace` · `/replay` · `/eval` | Share, inspect, replay, or score a trace |
| `/changes` · `/commit` · `/pr` | Review the diff, commit, and open a pull request |
| `/init` | Generate `AGENTS.md` from the project layout and scripts |
| `/worktree` | Create, list, use, or remove a git worktree |
| `/pr-factory --yes` | Branch, commit, push, and open a draft PR in one run |
| `/offline` · `/policy` | Local-only mode and the path/tool policy engine |
| `/evals` | Turn traces into regression cases and run them |
| `/serve` · `/attach` · `/detach` | Remote daemon server, stream a session, then detach cleanly |
| `/queue` | Inspect or clear messages queued while the agent is busy |

## Working and durable memory

Every turn now gets a `WORKING MEMORY` block before the transcript. It keeps the active goal, the latest follow-up, the files and commands touched, and the last verified result. If the user asks for a variation ("buat jadi 3D", "tambah animasi", "bisa tidak..."), the agent continues the same artifact instead of inventing a new project.

Durable memory is file-based and explicit. The agent reads it on every turn and writes only durable facts, not transcripts:

| File | Purpose | Write with |
| --- | --- | --- |
| `memory/MEMORY.md` | Environment quirks, project conventions, pitfalls, decisions | `memory_save` with `target="memory"` |
| `memory/USER.md` | User name, role, language, preferences, recurring goals | `memory_save` with `target="user"` |

`memory_read` inspects either file. The files are capped at 4,000 and 2,000 characters so they stay cheap to inject. Working memory is saved per project in `memory/working/<project>.json` and survives restarts. Session transcripts remain the source of truth for exact history.

## Autonomous mode

Exelyn Babu can run deterministic maintenance jobs without an LLM token. Only actionable reports are sent to the TUI and the connected Telegram bot: failures, blocked runs, repairs, cleanups, restarts, and routines that actually ran. Clean no-op scans stay quiet, and opening the TUI never emits a boot report.

| Feature | What it does | Token-free |
| --- | --- | --- |
| Repo watchdog | Runs package scripts on changed repos, classifies failures, applies safe repairs, retries | Yes |
| Service supervisor | Checks PID/port/health, restarts configured services with backoff | Yes |
| Routine queue | Runs JSON-defined maintenance steps with timeout and retry | Yes |
| Workspace janitor | Finds large files, secrets, stale branches, TODOs, and `npm audit` CVEs | Yes |
| Incident miner | Clusters repeated failures and writes recovery skills | Yes |
| Termux policy | Blocks heavy jobs on low battery, metered network, or quiet hours | Yes |
| Local model | Optional SmolLM2/Qwen GGUF for summaries and action selection | No API token |

```text
/autonomy status
/autonomy run watchdog
/autonomy run janitor
/autonomy jobs
/autonomy report
/autonomy telegram test
/autonomy model path /path/to/model.gguf
/autonomy model url http://127.0.0.1:8080/completion
/autonomy termux
/autonomy incidents mine
```

State lives in `memory/autonomy/` (`config.json`, `jobs.json`, `reports.json`, `incidents.json`, `routines.json`). Actionable reports are appended to the normal TUI chat, not a separate full-screen panel; quiet runs are recorded as `quiet` jobs without a chat message. Telegram reports use the existing bot token in `.env`; private chats that message the gateway are remembered in `memory/autonomy/telegram-chats.json`, and the sender also checks `TELEGRAM_CHAT_ID`, `TELEGRAM_ALLOWED_CHAT_IDS`, or `getUpdates` when the gateway is not polling.

### Ollama as the main provider

Ollama can drive the full agent loop, including native tool calls. Pull a tool-capable model first.

```bash
ollama pull qwen2.5:7b
export AI_PROVIDER=ollama
export OLLAMA_MODEL=qwen2.5:7b
export OLLAMA_TIMEOUT_MS=600000
export OLLAMA_NUM_CTX=8192
```

CPU-only machines need the longer timeout and an explicit context. `EXELYN_MAX_CONTEXT_CHARS` caps the system prompt; lower it to `6000` on a small box. The same loop recovers from a failed command, sends the error back to the model, and only stops with a blocker report after the retry budget is spent.

### Local model for 2 GB Android

Use `llama.cpp` with a GGUF file, not Ollama. Start with **SmolLM2-360M-Instruct Q4_K_M** (~258 MB). If free RAM is under 600 MB, use **SmolLM2-135M-Instruct Q4_K_M** (~101 MB). **Qwen2.5-0.5B-Instruct Q4_K_M** (~469 MB) is optional for better Indonesian summaries, but only when the phone has enough free RAM.

```bash
export EXELYN_LOCAL_MODEL="$HOME/models/smollm2-360m-instruct-q4_k_m.gguf"
export EXELYN_LLAMA_BIN="llama-cli"
```

The model is loaded on demand. The autonomy loop still works with rules and templates when the model is unavailable.

Example `memory/autonomy/config.json` additions:

```json
{
  "supervisor": {
    "services": [
      { "name": "api", "command": "node", "args": ["server.js"], "port": 3000, "pidFile": "logs/api.pid", "healthUrl": "http://127.0.0.1:3000/health" }
    ]
  },
  "routines": {
    "items": [
      {
        "id": "nightly",
        "name": "nightly",
        "intervalMs": 86400000,
        "steps": [
          { "name": "test", "command": "npm", "args": ["test"], "timeoutMs": 180000 }
        ]
      }
    ]
  }
}
```

## Providers

| Provider | Key | Notes |
| --- | --- | --- |
| NVIDIA NIM | `NVIDIA_API_KEY` | Supports the `exelyn-auto/free` fallback chain |
| Groq | `GROQ_API_KEY` | Free tier; `/setup` fetches the live model list and puts free models first |
| OpenRouter | `OPENROUTER_API_KEY` | Free defaults use tool-capable `:free` models; live catalog in `/setup` |
| Google Gemini | `GEMINI_API_KEY` | Google AI models |
| OpenAI | `OPENAI_API_KEY` | Paid |
| Ollama | — | Local; set `OLLAMA_HOST` / `OLLAMA_PORT` |

Run `/setup` in the TUI, choose a provider, paste the key, and EXELYN fetches the
provider model catalog. Models tagged `GRATIS` appear first, followed by models
that support native tools. The chosen model is locked to the current session so
the agent does not switch models mid-task. Use `/model` to change it deliberately
and `/quota` to inspect daily provider usage.

Free models automatically use a compact `free` tool profile: fewer tools, a
smaller prompt, and a lower step budget. Set `EXELYN_FREE_PROFILE=0` to disable
that behaviour. Daily limits are configurable with `EXELYN_QUOTA_OPENROUTER`,
`EXELYN_QUOTA_GROQ`, and similar variables; `0` means unlimited.

Minimal `.env`:

```env
AI_PROVIDER=nvidia
NVIDIA_API_KEY=nvapi-...
EXELYN_MODEL=exelyn-auto/free
```

API keys are read from the environment. `.env` is gitignored. Errors and logs are sanitized so credentials do not leak into the transcript.

## Platform notes

| Platform | Recommended path |
| --- | --- |
| Android | Termux from F-Droid, `pkg install nodejs-lts curl`, then the one-line installer |
| ChromeOS | Linux (Penguin/Crostini): install Node 18+, then the one-line installer |
| Linux | Any UTF-8 terminal with 256 colors; Node 18+ |
| macOS | Homebrew `node` + `git`; Terminal.app, iTerm2, Ghostty, Kitty, WezTerm |
| Windows | Windows Terminal + PowerShell 7, or WSL2 for the closest Linux path |
| Remote | SSH, tmux, screen, containers, VS Code Remote |

If the terminal is narrower than 60 columns, the layout drops the sidebar and keeps the transcript full-width. If stdout is not a TTY, use `npm run plain`.

## Troubleshooting

- **The TUI does not appear.** Make sure you are in an interactive TTY; use `exelyn-babu --plain` when piping output or running in CI.
- **`API key belum di-set`.** Run `exelyn-babu --plain`, type `setup`, then start `exelyn-babu` again.
- **The screen looks broken after a crash.** Run `reset`; the TUI restores the cursor and alternate screen on a normal exit.
- **A phone tool is missing.** Install `termux-api` and the Termux:API app from F-Droid.
- **The TUI looks stuck on `menjawab langsung`.** One turn is bounded by `EXELYN_TURN_TIMEOUT_MS` (default 15 minutes; set `0` to disable). When the provider or its fallback chain does not respond, the TUI shows a timeout error and releases the input instead of staying busy forever. The NVIDIA `exelyn-auto/free` chain also has a 75s total budget.

## Architecture

```mermaid
flowchart LR
  TUI[TUI<br/>render · input · sessions] --> O[Orchestrator]
  O --> L[Modern agent loop]
  L --> T[133 tools / 20 toolsets / 528 skills]
  L --> M[Memory · RAG · profile]
  L --> S[Skills Hub]
  T --> G[Guardrails]
  T --> C[Cache]
  T --> P[Projects]
```

```text
main.js                  TUI by default; --plain for pipes/CI
orchestrator.js          intent routing and pipelines
agent/modern_loop.js     plan → tool → observe → final
agent/modern_tools.js    tool registry, toolsets, native schemas
agent/capabilities.js    capability catalog, profiles, token budget
agent/tool_router.js     intent routing, tool/skill selection
agent/skills.js          Skills Hub, progressive disclosure, autoCreate
agent/mcp.js             stdio + HTTP/SSE MCP, allowlists, health
agent/guardrails.js      repeat steering and failure hard-stop
agent/cache.js           tool/prompt cache with invalidation
mcp.catalog.json         curated MCP servers and safe defaults
skills/packs/            528 imported skills with licenses and attribution
utils/projects.js        multi-folder project store
tui/                     frame layout, editor, palette, sessions, capture
ui/TuiRenderer.js         transcript blocks and compact tool cards
provider/                NVIDIA, Groq, OpenRouter, Gemini, OpenAI, Ollama
tools/                   web, browser, RAG, files, plugins, Termux:API
agent/autonomy/          scheduler, watchdog, supervisor, janitor, routines, incidents, local model
gateway/                 Telegram and WhatsApp
```

## Security model

- Write and exec tools require approval unless you explicitly enable auto-approval.
- File tools resolve inside the active project; absolute paths are checked against project roots.
- Every write/edit creates a checkpoint; `/rollback` restores the previous content.
- Guardrails stop repeated identical calls and repeated failures before they burn the context window.
- Secrets stay in `.env` or the process environment; transcripts and error messages are redacted.
- MCP servers are opt-in per config, default to `readOnly`, can restrict tools with `allowTools`, and are checked by `/mcp health`.
- Imported skill packs are pinned to an upstream commit; upstream hooks and marketplace manifests are excluded.
- The capability router caps visible schemas per turn, so a 660-capability catalog does not become a 660-schema prompt.

## Development

```bash
npm test                 # TUI, persona, tools, parity, provider tests
node main.js --check     # module and environment smoke check
npm run plain            # plain renderer
npm run setup:cli        # setup without the TUI
```

Tests cover ANSI-aware width/wrapping, mobile and desktop frame rendering, inline approval cards and docks, hidden internal events, the command registry, persona prompt, multi-line editor, provider fallback, tool safety, projects, skills, guardrails, and cache.

## Contributing

Small, focused pull requests are welcome. Use Conventional Commits, add a test for behavior changes, and keep the TUI usable down to 20 columns. If you find a rendering bug, include the terminal, width, and a screenshot or captured frame.

## License

MIT. See [LICENSE](./LICENSE).

## Bahasa Indonesia

Exelyn Babu adalah agent AI **terminal-first** untuk Termux, Linux, macOS, Windows, dan server remote. TUI full-screen-nya menyatukan project multi-folder, memory, skills, approval, checkpoint, dan output tool dalam satu layar — dari terminal Android 40 kolom sampai desktop 160 kolom.

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
npm run setup
npm start
```

Ketik `/help` untuk semua perintah, `Ctrl+K` untuk command palette, dan `Ctrl+T` untuk berganti Chat/Crew. Semua fitur lama tetap ada; tidak ada yang dihapus.

<div align="center">

**If Exelyn Babu saves you a context switch, star the repo.**
It helps more terminal people find it.

</div>
