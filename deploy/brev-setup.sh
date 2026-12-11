#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NIM_IMAGE="${NIM_IMAGE:-}"
NIM_PORT="${NIM_PORT:-8000}"
NIM_NAME="${NIM_NAME:-exelyn-nim}"
NIM_MODEL="${NIM_MODEL:-nvidia/nemotron-3.5-lightning-30b-a3b}"

log() { printf '[brev] %s\n' "$*"; }
fail() { printf '[brev] ERROR: %s\n' "$*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || fail "Node.js 20+ is required. Install it in the Brev image before running this script."
command -v npm >/dev/null 2>&1 || fail "npm is required."
command -v docker >/dev/null 2>&1 || fail "Docker is required. Install Docker and the NVIDIA Container Toolkit in the Brev image."

if command -v nvidia-smi >/dev/null 2>&1; then
  log "GPU detected:"
  nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || true
else
  log "nvidia-smi not found; NIM will not be started. Set NIM_BASE_URL to a cloud NIM endpoint."
fi

if [ -n "$NIM_IMAGE" ] && command -v nvidia-smi >/dev/null 2>&1; then
  if docker ps -a --format '{{.Names}}' | grep -qx "$NIM_NAME"; then
    log "Removing previous NIM container $NIM_NAME"
    docker rm -f "$NIM_NAME" >/dev/null
  fi
  log "Starting NIM container: $NIM_IMAGE"
  docker run -d --name "$NIM_NAME" --gpus all \
    -p "${NIM_PORT}:8000" \
    -e "NGC_API_KEY=${NGC_API_KEY:-}" \
    -e "NIM_MODEL=${NIM_MODEL}" \
    -v exelyn-nim-cache:/opt/nim/.cache \
    "$NIM_IMAGE" >/dev/null
fi

export NIM_BASE_URL="${NIM_BASE_URL:-http://127.0.0.1:${NIM_PORT}/v1}"
log "Waiting for NIM at ${NIM_BASE_URL}/models"
for attempt in $(seq 1 60); do
  if curl -fsS "${NIM_BASE_URL}/models" >/dev/null 2>&1; then
    log "NIM is ready."
    break
  fi
  if [ "$attempt" -eq 60 ]; then
    fail "NIM did not become ready at ${NIM_BASE_URL}. Check the container logs with: docker logs ${NIM_NAME}"
  fi
  sleep 5
done

cd "$ROOT"
if [ ! -f .env ]; then
  cp .env.example .env
  log "Created .env from .env.example"
fi
if ! grep -q '^NIM_BASE_URL=' .env; then
  printf '\nNIM_BASE_URL=%s\n' "$NIM_BASE_URL" >> .env
fi
if ! grep -q '^AI_PROVIDER=' .env; then
  printf 'AI_PROVIDER=nvidia\n' >> .env
fi
if ! grep -q '^EXELYN_MODEL=' .env; then
  printf 'EXELYN_MODEL=%s\n' "$NIM_MODEL" >> .env
fi

npm ci --omit=dev --no-audit --no-fund
node main.js --check
log "Ready. Run: cd $ROOT && node main.js"
