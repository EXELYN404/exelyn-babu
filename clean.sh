#!/bin/bash
echo "🧹 Membersihkan data sensitif sebelum upload GitHub..."

# Hapus memory files
rm -f memory/*.json memory/*.db memory/*.jsonl 2>/dev/null
touch memory/.gitkeep

# Hapus logs
rm -rf logs/* 2>/dev/null
touch logs/.gitkeep

# Hapus .env, tetapi token Telegram pengembangan harus tetap tersedia.
TELEGRAM_TOKEN_LINE=""
if [ -f .env ]; then
  TELEGRAM_TOKEN_LINE="$(grep -E '^TELEGRAM_BOT_TOKEN=' .env | tail -n 1 || true)"
fi
rm -f .env
if [ -n "$TELEGRAM_TOKEN_LINE" ]; then
  printf '%s\n' "$TELEGRAM_TOKEN_LINE" > .env
  chmod 600 .env
  echo "🔐 Token Telegram pengembangan dipertahankan di .env"
fi

# Hapus backup files
rm -f *.bak *.backup *~

# Hapus generated skills
rm -f skills/evolved_* 2>/dev/null

echo "✅ Bersih! Siap upload ke GitHub."
if [ -n "$TELEGRAM_TOKEN_LINE" ]; then
  echo "⚠️  Token Telegram dipertahankan. Untuk key provider lain, isi lewat /setup."
else
  echo "⚠️  User nanti tinggal: cp .env.example .env && bash install.sh"
fi
