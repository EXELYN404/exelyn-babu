# OAuth Providers and Model Catalog

This app is a terminal/TUI agent. The OAuth flow starts a temporary loopback
HTTP server, opens the provider's official consent page, and returns to the TUI
automatically. No API key copy-paste is required.

## One-click commands

```text
/auth                         # choose a provider
/auth openrouter              # OpenRouter PKCE
/auth huggingface             # Hugging Face PKCE
/provider                     # provider hub: connect, refresh, disconnect
/setup openrouter             # connect or paste a key
/models all                   # free-first combined catalog
```

After OAuth succeeds the app fetches the live catalog and activates the best
free tool-capable model. The picker keeps free models in the top section and
paid models below it, with per-1M-token prices when the provider exposes them.

## Environment

```dotenv
# OpenRouter: no client ID or secret is required.
# Hugging Face: a public client ID is bundled; set this only to override it.
# HF_CLIENT_ID=
# HF_CLIENT_SECRET is not used for a public app.

# GitHub OAuth app for device flow. GitHub Models itself is retired.
GITHUB_OAUTH_CLIENT_ID=
# GITHUB_OAUTH_CLIENT_SECRET= # optional, only for a web flow
```

Tokens and API keys are encrypted with AES-256-GCM in
`~/.exelyn/providers.json` (mode `0600`). The local key is generated at
`~/.exelyn/vault.key` (mode `0600`). Set `EXELYN_VAULT_KEY` to a base64-encoded
32-byte key if you manage the key outside the local filesystem.

## OpenRouter

OpenRouter uses OAuth 2.0 PKCE. There is no OAuth app to create.

1. Run `/auth openrouter`.
2. Approve the request in the browser.
3. The callback is `http://localhost:<random-port>/oauth/callback`.
4. The code is exchanged at `https://openrouter.ai/api/v1/auth/keys` and the
   returned key is stored as the OpenRouter credential.

## Hugging Face

End users do not need to create an OAuth app. The CLI ships a public client
ID for the EXELYN AGENT app, so the only step is `/auth huggingface` and
Approve. Set `HF_CLIENT_ID` only if you want to use your own OAuth app.

For a custom app:

1. Open <https://huggingface.co/settings/applications/new>.
2. Create a **public** OAuth app (no client secret) for a CLI.
3. Add these redirect URIs:
   - `http://localhost/oauth/callback`
   - `http://127.0.0.1/oauth/callback`
4. Copy the client ID into `HF_CLIENT_ID`.
5. Run `/auth huggingface`.

The app requests `openid profile inference-api`, uses
`https://huggingface.co/oauth/authorize`, and exchanges the code at
`https://huggingface.co/oauth/token`. Hugging Face accepts a loopback redirect
with any port when the registered URI has no port.

## GitHub Models

GitHub Models was retired on **30 July 2026**. Its playground, model catalog,
and inference API are no longer available. The provider is shown as
`retired` and cannot be connected. The GitHub device-flow implementation is
kept for GitHub OAuth apps, but it is not a substitute for the retired Models
service. Use OpenRouter, Hugging Face, or another provider instead.

If you still need a GitHub OAuth app for another integration:

1. Open <https://github.com/settings/applications/new>.
2. Set the callback URL to `http://localhost/oauth/callback`.
3. Copy the client ID into `GITHUB_OAUTH_CLIENT_ID`.
4. The CLI uses the device flow, so no client secret is needed.

## Free-first rules

- OpenRouter: free when the model id ends in `:free`, or both prompt and
  completion prices are zero.
- Hugging Face: free when a live inference provider reports `is_free: true`, or
  both input and output prices are zero. Monthly credits are account-level and
  are not reported as a per-model free flag.
- Paid models are never hidden. They are placed below free models and show
  input/output price per 1M tokens when available.
