#!/usr/bin/env bash
# Fetch shallow OpenHands reference sources outside this repository.
# They are for comparison only and must not be committed into Exelyn.

set -e

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${1:-$(dirname "$ROOT")}"

fetch() {
  local repo="$1"
  local dir="$2"
  if [ -d "$TARGET/$dir/.git" ]; then
    echo "updating $dir"
    git -C "$TARGET/$dir" fetch --depth 1 origin main
    git -C "$TARGET/$dir" reset --hard origin/main
  else
    echo "cloning $dir"
    git clone --depth 1 --filter=blob:none "https://github.com/$repo.git" "$TARGET/$dir"
  fi
  printf '%s %s\n' "$dir" "$(git -C "$TARGET/$dir" rev-parse HEAD)"
}

fetch "OpenHands/OpenHands" "openhands-reference"
fetch "OpenHands/software-agent-sdk" "openhands-sdk-reference"
