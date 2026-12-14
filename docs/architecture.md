# Exelyn Agent Architecture

This document is the architectural source of truth for runtime introspection. The agent reads it together with `package.json`, `.version`, `EXELYN.md`, `README.md`, the tool registry, toolsets, profiles, and the running source tree.

## Entry points

- `main.js` starts the TUI and plain CLI.
- `index.js` exposes the programmatic entry point.
- `orchestrator.js` coordinates plans, tools, and multi-step turns.
- `server/remote.js` exposes the remote session service, A2A 1.0 endpoint, agent card, and AG-UI event stream.
- `agent/a2a.js` implements A2A server tasks, streaming, and a client for remote agents.
- `agent/agui.js` maps runtime events to AG-UI Server-Sent Events.
- `agent/proof_bundle.js` records A2A execution events into a signed proof bundle and verifies remote proofs.

## Layers

- **Agent runtime** (`agent/`): the turn loop, task frame, tool registry, task contract, evidence, verification, coding guard, recovery, memory, autonomy, and gateways.
- **Providers** (`provider/`): hosted, local, and OpenAI-compatible model adapters with routing and fallback.
- **Core** (`core/`): durable memory, updates, compression, navigation, and legacy Babu subsystems.
- **Gateways** (`gateway/`): Telegram and WhatsApp delivery.
- **Interfaces** (`tui/`, `ui/`, `public/`): terminal and web surfaces.
- **Tools and skills** (`tools/`, `skills/`): executable helpers and progressive-disclosure procedures.
- **Configuration and utilities** (`config/`, `utils/`): policies, paths, redaction, memory, and timeouts.

## Turn lifecycle

1. Safety rails and the intent firewall validate the request.
2. Context references and auto-context load only relevant files.
3. The task frame and task contract define the goal, target, and acceptance criteria.
4. Working memory scopes the active task and drops unrelated history.
5. The agent loop selects tools, records observations, and checks evidence.
6. The coding, web, and completion gates require real verification before a final answer.

## Runtime introspection

`agent/self_model.js` builds a live snapshot from the running repository. It reports identity, version, runtime, architecture, source counts, tools, toolsets, profiles, skills, docs, feature areas, git state, limits, and grounding sources. The snapshot invalidates when key files or source directories change. Identity, capability, architecture, version, and runtime questions are answered from this snapshot before any web search or model guess.

## Grounding rules

- Package metadata is authoritative for version, scripts, engines, and dependencies.
- `EXELYN.md` is authoritative for persona and identity.
- The live tool registry is authoritative for tool names, descriptions, toolsets, and risk.
- The filesystem and source tree are authoritative for architecture and feature availability.
- A stale prompt template or an internet result must not override the live snapshot.
