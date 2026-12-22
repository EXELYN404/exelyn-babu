# Agent interoperability

Exelyn exposes the same runtime through four agent protocols. The server routes are active whenever the remote server is running; no per-request feature flag is required.

## A2A 1.0

- Agent card: `GET /.well-known/agent-card.json` (legacy alias: `/.well-known/agent.json`)
- JSON-RPC endpoint: `POST /a2a`
- Streaming endpoint: `POST /a2a` with `SendStreamingMessage` or `SubscribeToTask`
- Supported methods: `SendMessage`, `SendStreamingMessage`, `GetTask`, `ListTasks`, `CancelTask`, `SubscribeToTask`, `GetExtendedAgentCard`
- Push notifications are advertised as unsupported. Task state is persisted under `memory/a2a/tasks`.

Example:

```bash
curl -s http://127.0.0.1:4096/.well-known/agent-card.json

curl -s http://127.0.0.1:4096/a2a \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"SendMessage","params":{"message":{"role":"ROLE_USER","messageId":"m1","parts":[{"text":"Review the failing test"}]}}}'
```

The agent also consumes remote A2A agents with `a2a_card`, `a2a_send`, `a2a_get`, `a2a_list`, and `a2a_cancel`. Set `EXELYN_A2A_TOKEN` for a shared bearer token.

## AG-UI

- Endpoint: `POST /agui` (alias: `POST /api/agui`)
- Input: `RunAgentInput` with `threadId`, `runId`, `messages`, `state`, `tools`, `context`, and `forwardedProps`
- Output: Server-Sent Events with `RUN_STARTED`, `STATE_SNAPSHOT`, `TEXT_MESSAGE_*`, `TOOL_CALL_*`, `STATE_DELTA`, `RUN_FINISHED`, and `RUN_ERROR`

```bash
curl -N http://127.0.0.1:4096/agui \
  -H 'Content-Type: application/json' \
  -H 'Accept: text/event-stream' \
  -d '{"threadId":"t1","runId":"r1","messages":[{"role":"user","content":"Check the landing page"}]}'
```

## Proof-Carrying A2A

Every completed A2A task carries a `proof` artifact with media type `application/vnd.exelyn.proof+json`. The artifact is self-contained: it includes the attested event chain, the signed manifest, the public key, the result hash, saved files, and a signed bundle digest.

A receiving agent can verify it with `a2a_verify_proof` or `a2a.verifyTaskProof(task)` before trusting the result. Verification checks the SHA-256 chain, every entry data hash, the Ed25519 manifest signature, the signed bundle digest, the result output hash, and the saved-file list. A tampered or missing proof is rejected; `a2a_send` refuses to return an invalid proof as a trusted result.

```bash
curl -s http://127.0.0.1:4096/a2a   -H 'Content-Type: application/json'   -d '{"jsonrpc":"2.0","id":1,"method":"GetTask","params":{"id":"task-..."}}'
```

The task response contains the `proof` artifact. Verification is automatic for `a2a_send` and `a2a_verify_proof`; no feature flag is required.

## Structured output contract

`POST /api/run` accepts `response_schema` (or `responseSchema`). AG-UI clients can pass the same object in `forwardedProps.responseSchema`. The final answer is extracted from JSON or a fenced JSON block, validated against the schema, and normalized. A mismatch becomes a retryable blocker so the agent can repair it instead of returning invalid data. The `structured_output` tool exposes the same validator for one-off checks.

## MCP and ACP

MCP client tools and OAuth are configured in `mcp.json`. Exelyn also runs as an MCP server over stdio with `npm run mcp:serve`, or over Streamable HTTP at `POST /mcp`. It exposes `exelyn_run`, `exelyn_status`, and `exelyn_tools`. ACP agents run over stdio with `acp_agent`. The A2A layer is the network-facing complement to both.

## ACP server

`node main.js acp` serves ACP v1 on stdio from the Node runtime. `node main.js acp --lyn` runs `dist/exelyn-acp`, the same server compiled from Lyn, which applies the kernel policy gate before every turn and appends each prompt and result to the hash-chained ledger. Both answer `initialize`, `session/new`, `session/prompt`, and `session/cancel`, and stream `session/update` notifications for thoughts, tool calls, and messages.

```bash
node main.js acp --lyn
EXELYN_ACP_IMPL=lyn node main.js acp
```

The Lyn binary must exist; `core_lyn/build.sh` builds it. When it is missing, `--lyn` prints a warning and falls back to the Node server. `npm run acp:lyn` wraps the same command.

## Wiring an editor

Exelyn is a stdio agent server: the client starts it, writes JSON-RPC on stdin, and reads updates on stdout. Registering it takes one command:

```bash
node main.js acp --install              # write the Zed settings and verify the handshake
node main.js acp --install --shortcut   # also add a desktop launcher for next time
node main.js acp --uninstall            # remove the entry again
```

`--install` finds the Zed settings file (`$XDG_CONFIG_HOME/zed/settings.json`, else `~/.config/zed/settings.json`), adds the `Exelyn` entry next to any agents already configured, keeps your comments and formatting, saves the previous file as `settings.json.exelyn-backup`, and then starts the agent once to confirm the handshake. It is safe to run repeatedly: a second run reports `already registered` and writes nothing.

With `--shortcut` the same setup becomes a double-click from the application menu: the generated `.desktop` entry runs `acp --install` with `Terminal=false`, so there is nothing to type.

Zed detects the settings change immediately. Pick **Exelyn** from the new-thread menu and run `dev: open acp logs` from the command palette to watch the frames.

Editors other than Zed read the same descriptor. Print it instead of copying paths by hand:

```bash
node main.js acp --print-config          # Zed agent_servers block
node main.js acp --print-config json     # generic command/args descriptor
```

The block that `--install` writes looks like this:

```json
{
  "agent_servers": {
    "Exelyn": {
      "command": "/usr/local/bin/node",
      "args": ["/home/you/exelyn-babu/main.js", "acp", "--lyn"],
      "env": {}
    }
  }
}
```

Any other ACP client accepts the same descriptor: `command` plus `args`, with the client choosing the working directory. The launcher pins `EXELYN_ROOT` itself, so the agent does not need to live inside the project you open in the editor.

If a client insists on an executable without an interpreter, point it at the binary and set the environment yourself:

```json
{
  "command": "/home/you/exelyn-babu/dist/exelyn-acp",
  "args": [],
  "env": { "EXELYN_ROOT": "/home/you/exelyn-babu" }
}
```

What the editor gets:

- turns are gated by the kernel policy before any tool runs;
- every prompt and result lands in `~/.exelyn/acp/acp.db` as a hash-chained ledger;
- thoughts, tool calls, and tool results stream as separate updates, so the editor timeline shows real progress.

Troubleshooting:

- `ACP binary not found` → run `core_lyn/build.sh`.
- The thread starts but every turn fails → check `node main.js run "hello" --json` works on its own; the ACP server reuses that runtime.
- You want the Node implementation → use `args: ["...", "acp", "--js"]`.

## Security

The remote server keeps `EXELYN_SERVER_TOKEN` support. Agent cards are public discovery metadata; A2A and AG-UI calls use the same bearer or `X-Exelyn-Token` authorization as the rest of the remote API. Do not expose the server without a token on a public interface.
