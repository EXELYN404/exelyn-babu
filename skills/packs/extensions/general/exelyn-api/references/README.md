# Exelyn Cloud API references

This skill ships a minimal client plus a short list of the most useful endpoints.

The V1 app server routes are served from the Exelyn Cloud app host:

- Base URL (default): `https://app.all-hands.dev`
- API prefix: `/api/v1`

Key concepts:

- **App server** endpoints use Bearer auth (`Authorization: Bearer <EXELYN_CLOUD_API_KEY>`).
- **Agent server** endpoints are served by the sandbox runtime and use session auth (`X-Session-API-Key`).

## Official docs

- https://docs.exelyn.dev/exelyn/usage/cloud/cloud-api
- https://docs.exelyn.dev/exelyn/usage/api/v1

## Implementation source of truth

If you need deeper, up-to-date definitions, prefer the current app-server implementation in `Exelyn/Exelyn`:

- `exelyn/app_server/v1_router.py`
- `exelyn/app_server/app_conversation/app_conversation_router.py`
- `exelyn/app_server/app_conversation/app_conversation_models.py`

For the authored docs source, see `Exelyn/docs`:

- `exelyn/usage/cloud/cloud-api.mdx`
- `exelyn/usage/api/v1.mdx`

(The legacy V0 API routes still live under `exelyn/server/routes/`, but new integrations should use V1.)
