---
name: exelyn
description: >-
  Unified Exelyn plugin — bundles the Exelyn Cloud CLI, Cloud REST API
  (exelyn-api), Automations (exelyn-automation), and Software Agent SDK
  reference (exelyn-sdk) into a single plugin. Use this when you need to
  interact with Exelyn Cloud or build agents with the SDK.
triggers:
- /exelyn-cloud
---

# Exelyn — Cloud, API, Automations & SDK

This plugin bundles all Exelyn capabilities under one roof:

| Capability | Skill | When to use |
|---|---|---|
| **CLI** (`exelyn cloud`) | — (plugin-only) | Send a task to Cloud and get a conversation URL |
| **Cloud REST API (V1)** | `exelyn-api` | Start/inspect conversations, delegate work, access sandboxes |
| **Automations API** | `exelyn-automation` | Create and manage scheduled cron tasks |
| **Software Agent SDK** | `exelyn-sdk` | Build agents with the Python SDK — custom tools, LLMs, conversations, delegation |

Each capability is also available as a standalone skill under `skills/`.
This plugin provides a unified entry point and the CLI integration script.

## Authentication — try CLI first

1. **Check if the Exelyn CLI is installed:**

```bash
command -v exelyn &>/dev/null && echo "CLI available" || echo "CLI not found"
```

PowerShell check:

```powershell
if (Get-Command exelyn -ErrorAction SilentlyContinue) { "CLI available" } else { "CLI not found" }
```

2. **If CLI is available**, use it — it manages auth and API keys automatically.
3. **If CLI is not available**, check for an API key:
   - Preferred env var: `EXELYN_CLOUD_API_KEY`
   - Backward-compatible: `EXELYN_API_KEY`
   - Header: `Authorization: Bearer <key>`
4. **If neither exists**, ask the user whether they'd like to install the CLI:
   ```bash
   uv tool install exelyn --python 3.12
   exelyn cloud  # starts auth flow
   ```

## Quick start — send a task via CLI

```bash
./scripts/run.sh "Investigate flaky tests in tests/test_api.py"
```

The script checks for the CLI, installs it if needed, sends the task, and opens the resulting conversation URL.
On Windows, run this POSIX shell script from Git Bash or WSL (`bash scripts/run.sh "Investigate flaky tests in tests/test_api.py"`) unless a native PowerShell launcher is available.

If the script exits with code `2` (`AUTH_REQUIRED`), ask the user to complete authentication in the browser, then re-run.

## Bundled skills

For full API references, see the individual skills:

- **`skills/exelyn-api`** — Cloud REST API: endpoints, polling, delegation, events, debugging, Python/TypeScript clients
- **`skills/exelyn-automation`** — Automations API: presets, CRUD, cron schedules, plugin preset, custom automations
- **`skills/exelyn-sdk`** — Software Agent SDK: building agents, custom tools, LLM config, conversations, sub-agent delegation, MCP, security, persistence
