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
  --exclude='node_modules' \
  --exclude='dist' \
  --exclude='logs' \
  --exclude='memory' \
  --exclude='.env' \
  --exclude='bin' \
  --exclude='.exelyn-agent' \
  --exclude='test' \
  --exclude='android' \
  --exclude='.github' \
  --exclude='.exelyn/repo-map*' \
  --exclude='*.apk' \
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
