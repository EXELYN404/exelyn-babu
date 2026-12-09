#!/bin/bash
echo "Compiling EXELYN BABU ke single binary..."

# Cek dependencies
command -v node >/dev/null 2>&1 || { echo "Node.js required!"; exit 1; }

# Install pkg globally
npm install -g pkg 2>/dev/null || npm install --save-dev pkg

# Compile
npx pkg . --targets node18-linux-arm64 --output bin/exelyn-babu

if [ -f bin/exelyn-babu ]; then
    chmod +x bin/exelyn-babu
    echo "Single binary created: bin/exelyn-babu"
    echo "   Size: $(du -h bin/exelyn-babu | cut -f1)"
    echo "   Run: ./bin/exelyn-babu"
else
    echo "❌ Compilation failed"
fi
