#!/bin/bash
echo "Compiling EXELYN BABU ke single binary..."

# Cek dependencies
command -v node >/dev/null 2>&1 || { echo "Node.js required!"; exit 1; }


# Compile (EXELYN_TARGET: node22-linux-x64, node22-win-x64, node22-macos-arm64, ...)
TARGET="${EXELYN_TARGET:-node22-linux-arm64}"
rm -f web/.token
OUT="${EXELYN_OUT:-bin/exelyn-babu}"
mkdir -p "$(dirname "$OUT")"
node node_modules/@yao-pkg/pkg/lib-es5/bin.js . --targets "$TARGET" --output "$OUT"

if [ -f "$OUT" ]; then
    chmod +x "$OUT"
    echo "Single binary created: $OUT ($TARGET)"
    echo "   Size: $(du -h "$OUT" | cut -f1)"
    echo "   Run: $OUT"
else
    echo "❌ Compilation failed"
fi
