#!/usr/bin/env bash
# Build the Exelyn Kernel with the Lyn toolchain.
#
#   ./build.sh          release binary at dist/exelyn-kernel
#   ./build.sh --asan   AddressSanitizer binary at dist/exelyn-kernel-asan
set -euo pipefail
cd "$(dirname "$0")"

LYN="${LYN_BIN:-lyn}"
if ! command -v "$LYN" >/dev/null 2>&1; then
  echo "lyn is not installed; see https://github.com/Exelyn-Research/lyn-lang" >&2
  exit 1
fi

mkdir -p ../dist
"$LYN" verify src/main.lyn --ai-json

if [ "${1:-}" = "--asan" ]; then
  "$LYN" build src/main.lyn -o ../dist/exelyn-kernel-asan --asan
  echo "built $(cd .. && pwd)/dist/exelyn-kernel-asan"
else
  "$LYN" build src/main.lyn -o ../dist/exelyn-kernel --release
  echo "built $(cd .. && pwd)/dist/exelyn-kernel"
fi
