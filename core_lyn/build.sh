#!/usr/bin/env bash
# Build the Exelyn kernel and the ACP server with the Lyn toolchain.
#
#   ./build.sh          release binaries at dist/exelyn-kernel and dist/exelyn-acp
#   ./build.sh --asan   AddressSanitizer binaries with an -asan suffix
set -euo pipefail
cd "$(dirname "$0")"

LYN="${LYN_BIN:-lyn}"
if ! command -v "$LYN" >/dev/null 2>&1; then
  echo "lyn is not installed; see https://github.com/Exelyn-Research/lyn-lang" >&2
  exit 1
fi

MODE="release"
SUFFIX=""
if [ "${1:-}" = "--asan" ]; then
  MODE="asan"
  SUFFIX="-asan"
fi

mkdir -p ../dist

"$LYN" verify src/main.lyn --ai-json
"$LYN" verify src/acp.lyn --ai-json

for target in "src/main.lyn:exelyn-kernel" "src/acp.lyn:exelyn-acp"; do
  src="${target%%:*}"
  name="${target##*:}"
  "$LYN" build "$src" -o "../dist/$name$SUFFIX" "--$MODE"
  echo "built $(cd .. && pwd)/dist/$name$SUFFIX"
done
