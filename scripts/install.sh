#!/usr/bin/env bash
set -euo pipefail

REPO="EXELYN404/exelyn-babu"
VERSION="${EXELYN_VERSION:-v1.1.5}"
ASSET_URL="https://github.com/${REPO}/releases/download/${VERSION}/exelyn-babu-linux.tar.gz"
DEST="${EXELYN_HOME:-$HOME/.local/share/exelyn-babu}"

if [ -n "${PREFIX:-}" ] && [ -d "${PREFIX}/bin" ]; then
  BIN_DIR="${EXELYN_BIN:-${PREFIX}/bin}"
else
  BIN_DIR="${EXELYN_BIN:-$HOME/.local/bin}"
fi

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || die "Node.js 18+ is required. Install it first: https://nodejs.org"
NODE_BIN="$(command -v node)"
NODE_MAJOR="$("$NODE_BIN" -p "process.versions.node.split('.')[0]")"
[ "$NODE_MAJOR" -ge 18 ] || die "Node.js 18+ is required (found $("$NODE_BIN" -v))."

case "$(uname -s)" in
  Linux|Android) ;;
  *) die "This installer supports Linux, ChromeOS Linux, and Termux. For Windows, use the README instructions." ;;
esac

command -v tar >/dev/null 2>&1 || die "tar is required."
if command -v curl >/dev/null 2>&1; then
  download() { curl -fL --progress-bar "$1" -o "$2"; }
elif command -v wget >/dev/null 2>&1; then
  download() { wget -q --show-progress "$1" -O "$2"; }
else
  die "curl or wget is required."
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

say "Installing Exelyn Babu..."
say "  source: $ASSET_URL"
say "  target: $DEST"
download "$ASSET_URL" "$TMP_DIR/exelyn-babu.tar.gz"

mkdir -p "$DEST" "$BIN_DIR"
tar -xzf "$TMP_DIR/exelyn-babu.tar.gz" -C "$DEST"

# Carry over an existing provider config without printing its contents.
if [ ! -f "$DEST/.env" ]; then
  for candidate in "$PWD/.env" "$HOME/exelyn-babu/.env" "$HOME/.exelyn-babu/.env" "$HOME/.config/exelyn-babu/.env"; do
    if [ -f "$candidate" ]; then
      cp "$candidate" "$DEST/.env"
      chmod 600 "$DEST/.env"
      say "Imported existing provider config."
      break
    fi
  done
fi

cat > "$BIN_DIR/exelyn-babu" <<EOF
#!/usr/bin/env bash
exec "$NODE_BIN" "$DEST/main.js" "\$@"
EOF
chmod +x "$BIN_DIR/exelyn-babu"

if ! printf ':%s:' "$PATH" | grep -Fq ":$BIN_DIR:"; then
  PATH_LINE="export PATH=\"$BIN_DIR:\$PATH\""
  for rc in "$HOME/.bashrc" "$HOME/.zshrc"; do
    [ -f "$rc" ] || continue
    grep -Fqx "$PATH_LINE" "$rc" 2>/dev/null || printf '\n%s\n' "$PATH_LINE" >> "$rc"
  done
  say ""
  say "Added $BIN_DIR to PATH for new shells."
  say "For this shell, run: export PATH=\"$BIN_DIR:\$PATH\""
fi

say ""
say "Installed. Start with:"
say "  exelyn-babu"
say ""
say "Your existing provider config is reused when found. Run /setup only to change it."
