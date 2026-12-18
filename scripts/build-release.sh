#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="v$(node -p "require('${ROOT}/package.json').version")"
DIST="$ROOT/dist"
STAGE="$DIST/stage"

node "$ROOT/scripts/sync-release-docs.js"

rm -rf "$DIST"
mkdir -p "$STAGE"

tar -cf - -C "$ROOT" \
  --exclude='.git' \
  --exclude='.github' \
  --exclude='.openhands' \
  --exclude='.agents' \
  --exclude='.tmp_skills' \
  --exclude='.exelyn' \
  --exclude='.exelyn-agent' \
  --exclude='node_modules' \
  --exclude='dist' \
  --exclude='build' \
  --exclude='logs' \
  --exclude='memory' \
  --exclude='benchmarks/results' \
  --exclude='temp' \
  --exclude='backups' \
  --exclude='output' \
  --exclude='.cache' \
  --exclude='.env' \
  --exclude='web/.token' \
  --exclude='*.token' \
  --exclude='mcp.json' \
  --exclude='bin' \
  --exclude='test' \
  --exclude='skills/packs' \
  --exclude='__pycache__' \
  --exclude='*.pyc' \
  --exclude='tests' \
  --exclude='android' \
  --exclude='*.apk' \
  --exclude='*.log' \
  --exclude='*.mp4' \
  . | tar -xf - -C "$STAGE"

mkdir -p "$STAGE/memory" "$STAGE/logs"
touch "$STAGE/memory/.gitkeep" "$STAGE/logs/.gitkeep"

(
  cd "$STAGE"
  npm ci --omit=dev --no-audit --no-fund --loglevel=error
)

tar -czf "$DIST/exelyn-babu-linux.tar.gz" -C "$STAGE" .
cp "$DIST/exelyn-babu-linux.tar.gz" "$DIST/exelyn-babu-termux.tar.gz"

cp "$ROOT/scripts/install.sh" "$DIST/install-${VERSION}.sh"
cp "$ROOT/scripts/install.sh" "$DIST/install.sh"
chmod +x "$DIST/install-${VERSION}.sh" "$DIST/install.sh"

printf 'Built %s\n' "$VERSION"
sha256sum "$DIST/exelyn-babu-linux.tar.gz" "$DIST/exelyn-babu-termux.tar.gz"
