#!/bin/bash
echo "Compiling EXELYN BABU ke single binary..."

# Cek dependencies
command -v node >/dev/null 2>&1 || { echo "Node.js required!"; exit 1; }


# Compile
node node_modules/@yao-pkg/pkg/lib-es5/bin.js . --targets node22-linux-arm64 --output bin/exelyn-babu

if [ -f bin/exelyn-babu ]; then
    chmod +x bin/exelyn-babu
    echo "Single binary created: bin/exelyn-babu"
    echo "   Size: $(du -h bin/exelyn-babu | cut -f1)"
    echo "   Run: ./bin/exelyn-babu"
else
    echo "❌ Compilation failed"
fi
