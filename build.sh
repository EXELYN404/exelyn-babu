#!/bin/bash
echo "Compiling EXELYN BABU ke single binary..."

# Cek dependencies
command -v node >/dev/null 2>&1 || { echo "Node.js required!"; exit 1; }


# Compile (EXELYN_TARGET: node22-linux-x64, node22-win-x64, node22-macos-arm64, ...)
TARGET="${EXELYN_TARGET:-node22-linux-arm64}"
OUT="${EXELYN_OUT:-bin/exelyn-babu}"
mkdir -p "$(dirname "$OUT")"

# Build the dark web frontend into web/dist (served by the local web API)
if [ -d web ]; then
    if [ ! -d web/node_modules ]; then npm --prefix web ci --ignore-scripts --no-audit --no-fund; fi
    npm --prefix web run build
fi
node node_modules/@yao-pkg/pkg/lib-es5/bin.js . --targets "$TARGET" --output "$OUT"

if [ -f "$OUT" ]; then
    chmod +x "$OUT"
    echo "Single binary created: $OUT ($TARGET)"
    echo "   Size: $(du -h "$OUT" | cut -f1)"
    echo "   Run: $OUT"
else
    echo "❌ Compilation failed"
fi
