# EXELYN BABU

**Terminal intelligence — TUI-first AI agent for Termux, Linux, and desktop terminals.**

Exelyn Babu is a modular Node.js agent with a full-screen terminal UI, a real personality system prompt, multi-agent crew mode, long-term memory, RAG, live web research, code generation, and Termux:API tools. It runs the same layout on a 40-column phone terminal and a 140-column desktop terminal.

```
╭──────────────────────────────────────────────────────────────────────╮
│ ◈ EXELYN BABU  v1.1.0        ● online  groq · llama-3.3-70b  10:24   │
│ Chat  Crew   sesi: refactor API          memory 12 / 40 / 6          │
├──────────────────────────────────────────────────────────────────────┤
│ ◆ Exelyn Babu  10:24                                                 │
│   Rencana refactor: pisahkan handler, tambah test, lalu deploy.      │
│ › You  10:25                                                         │
│   lanjut ke builder                                                  │
╭─ message ────────────────────────────────────────────────────────────╮
│ › _                                                                  │
╰──────────────────────────────────────────────────────────────────────╯
^K palette  ^L clear  ^T mode  ^C exit                 mem 12 · skills 6
╰──────────────────────────────────────────────────────────────────────╯
```

## Kenapa TUI?

CLI lama masih ada, tetapi TUI adalah antarmuka utama sekarang:

- **Satu layar, semua konteks** — provider, model, memory, mode, sesi, dan progress terlihat tanpa scroll log.
- **Konsisten di Android dan desktop** — layout responsif: sidebar muncul di layar lebar, transparan di layar sempit.
- **Streaming** — jawaban chat muncul token demi token.
- **Command palette** — `Ctrl+K`, cari perintah berdasarkan nama atau deskripsi.
- **Sesi persisten** — percakapan tersimpan di `memory/sessions/`, bisa pindah sesi kapan saja.
- **Log agent tidak merusak layar** — output internal ditangkap dan bisa dibuka lewat `/logs`.
- **Semua fitur lama tetap ada** — build, fix, research, automation, crew, RAG, memory, daemon, gateway, update, plugin, Termux:API.

## Mulai Cepat

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm start
```

`npm start` membuka TUI jika dijalankan di terminal interaktif.

```bash
npm run plain      # mode CLI sederhana (legacy)
npm run setup      # setup wizard di TUI
npm test           # unit test TUI dan persona
node main.js --check
```

## Instalasi per Terminal

Prasyarat umum:

- **Node.js 18+** — Node 20 LTS atau lebih baru disarankan.
- **npm** dan **Git**.
- Terminal TTY dengan UTF-8 dan warna 256. Lebar minimal 20 kolom; 80+ kolom lebih nyaman.
- API key salah satu provider, atau Ollama yang berjalan lokal.

Cek versi sebelum mulai:

```bash
node -v
npm -v
git --version
```

### Android — Termux

Gunakan **Termux dari F-Droid**, bukan versi lama dari Play Store.

```bash
pkg update && pkg upgrade -y
pkg install -y nodejs git
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm start
```

Atau pakai installer Termux:

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
bash install.sh
```

`install.sh` khusus Termux. Script ini memasang `nodejs`, `git`, `sqlite`, dan `curl`, lalu membuat `.env`.

Fitur Termux:API bersifat opsional:

```bash
pkg install -y termux-api
```

Setelah itu pasang aplikasi **Termux:API** dari F-Droid. Tanpa Termux:API, TUI tetap berjalan; tool HP saja yang tidak aktif.

### ChromeOS — Linux (Penguin)

ChromeOS menjalankan container Debian lewat **Linux development environment (Crostini)**. Buka aplikasi **Terminal** (hostname biasanya `penguin`), lalu:

```bash
sudo apt update
sudo apt install -y nodejs npm git
node -v
npm -v
```

Jika `node -v` masih di bawah 18, pasang Node 20 dari NodeSource:

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

Lalu lanjutkan:

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm start
```

Terminal ChromeOS mendukung TUI selama jendela Terminal cukup lebar. Jika `npm install` gagal karena permission, jangan pakai `sudo npm`; perbaiki ownership folder:

```bash
sudo chown -R "$USER:$USER" ~/exelyn-babu
```

### Linux

Debian/Ubuntu:

```bash
sudo apt update
sudo apt install -y git curl
# Jika nodejs dari repo distro masih < 18:
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

Fedora:

```bash
sudo dnf install -y nodejs npm git
```

Arch Linux:

```bash
sudo pacman -S --needed nodejs npm git
```

Setelah Node.js tersedia:

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm start
```

Terminal Linux yang didukung: GNOME Terminal, Konsole, Xfce Terminal, Kitty, Alacritty, WezTerm, xterm, tmux/screen, dan terminal terintegrasi VS Code. Selama TTY mendukung UTF-8 dan warna 256, TUI akan menyesuaikan lebar layar.

### macOS

Dengan Homebrew:

```bash
brew install node git
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm start
```

Jika Homebrew belum ada, pasang dari [brew.sh](https://brew.sh) atau unduh Node.js LTS dari [nodejs.org](https://nodejs.org). Git juga bisa dipasang lewat `xcode-select --install`.

Terminal macOS yang didukung: Terminal.app, iTerm2, Ghostty, Kitty, WezTerm, Warp, dan terminal terintegrasi VS Code.

### Windows

Native Windows memakai **Windows Terminal + PowerShell 7**:

```powershell
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Git.Git -e

git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
Copy-Item .env.example .env
npm start
```

Di Command Prompt, ganti `Copy-Item` dengan:

```bat
copy .env.example .env
```

WSL2 juga didukung dan merupakan pilihan yang paling dekat dengan Linux:

```powershell
wsl --install -d Ubuntu
```

Buka Ubuntu dari Windows Terminal, lalu ikuti langkah **Linux** di atas. Jangan menjalankan `install.sh` di Windows native; script itu hanya untuk Termux.

### Terminal lain, SSH, dan remote

Untuk terminal POSIX apa pun yang punya Node.js 18+:

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm start
```

TUI bisa dijalankan lewat SSH, tmux, screen, VS Code Remote SSH, atau terminal container. Jika stdin/stdout bukan TTY (misalnya pipe atau CI), gunakan fallback:

```bash
npm run plain
```

### Ringkasan dukungan

| Platform | Terminal yang didukung | Instalasi |
|---|---|---|
| Android | Termux, tmux di dalam Termux | `bash install.sh` atau `npm install` |
| ChromeOS | Linux (Penguin/Crostini), VS Code Remote | `sudo apt install nodejs npm git`, lalu `npm install` |
| Linux | GNOME Terminal, Konsole, Xfce Terminal, Kitty, Alacritty, WezTerm, xterm, tmux/screen, VS Code | `npm install` |
| macOS | Terminal.app, iTerm2, Ghostty, Kitty, WezTerm, Warp, VS Code | `npm install` |
| Windows | Windows Terminal + PowerShell 7, VS Code | `npm install` |
| Windows + WSL2 | Ubuntu di Windows Terminal | Ikuti langkah Linux |
| Remote | SSH, tmux, screen, container, VS Code Remote | `npm install` |

Setelah instalasi, jalankan setup TUI. Wizard ini menyimpan API key dan model ke `.env` otomatis, jadi tidak perlu mengedit file manual:

```bash
npm run setup   # membuka wizard di TUI
npm start       # TUI utama
```

`npm run setup:cli` tetap tersedia untuk setup CLI legacy.

## Setup Provider

Setup TUI menulis konfigurasi ke `.env` yang sudah di-ignore Git. Untuk setup manual, isi minimal satu provider di `.env`:

```env
AI_PROVIDER=groq
GROQ_API_KEY=gsk_...
```

Provider yang didukung:

| Provider | API key | Catatan |
|---|---|---|
| Groq | `GROQ_API_KEY` | Cepat, ada free tier |
| NVIDIA NIM | `NVIDIA_API_KEY` | Free tier |
| OpenRouter | `OPENROUTER_API_KEY` | Banyak model free |
| Google Gemini | `GEMINI_API_KEY` | Free tier |
| OpenAI | `OPENAI_API_KEY` | Berbayar |
| Ollama | — | Lokal, `OLLAMA_HOST` / `OLLAMA_PORT` |

Fallback otomatis berjalan kalau provider utama gagal dan provider lain punya API key. Kalau tidak ada key sama sekali, agent gagal cepat dengan pesan yang jelas. Provider dan model juga bisa diganti dari TUI tanpa restart.

### Model virtual `exelyn-auto/free`

`exelyn-auto/free` adalah satu pilihan model di provider NVIDIA NIM. Model ini mencoba beberapa model secara berurutan:

| Prioritas | Model aktual | Peran |
|---|---|---|
| 1 | `nvidia/nemotron-3.5-lightning-30b-a3b` | cepat, reasoning dimatikan |
| 2 | `nvidia/nemotron-3.5-bolt-e4b` | fallback ringan |
| 3 | `poolside/laguna-xs-2.1` | fallback non-reasoning |
| 4 | `moonshotai/kimi-k3.1-pro` | fallback JSON/tool |
| 5 | `mistralai/mistral-large-4-1t-a52b` | emergency |

Kalau model mengembalikan `429`, `500`, `502`, `503`, `504`, timeout, atau koneksi putus, agent pindah ke model berikutnya. Error akhir disanitasi; API key tidak pernah ditulis ke log atau pesan error.

```env
AI_PROVIDER=nvidia
NVIDIA_API_KEY=nvapi-...
EXELYN_MODEL=exelyn-auto/free
```

API key hanya dibaca dari `process.env.NVIDIA_API_KEY`; jangan commit `.env`.

## Keyboard

| Tombol | Aksi |
|---|---|
| `Enter` | Kirim pesan |
| `Alt+Enter` / `Ctrl+J` | Baris baru |
| `Ctrl+K` | Command palette |
| `Ctrl+L` | Bersihkan tampilan percakapan |
| `Ctrl+T` / `Shift+Tab` | Ganti mode Chat ↔ Crew |
| `Ctrl+C` | Dua kali untuk keluar |
| `Ctrl+D` | Keluar saat input kosong |
| `PgUp` / `PgDn` | Scroll transcript atau panel |
| `↑` / `↓` | Riwayat input |
| `Tab` | Autocomplete perintah slash |
| `Ctrl+A` / `Ctrl+E` | Awal / akhir baris |
| `Ctrl+W` | Hapus kata sebelum kursor |
| `Esc` | Tutup panel / bersihkan input |

## Perintah TUI

Ketik `/help` untuk daftar lengkap. Semua perintah juga muncul di command palette.

### Umum

| Perintah | Fungsi |
|---|---|
| `/help` | Semua perintah dan shortcut |
| `/status` | Provider, model, memory, daemon, gateway, sesi |
| `/clear` | Bersihkan tampilan (riwayat sesi tetap) |
| `/new` | Sesi baru |
| `/sessions` | Daftar dan pindah sesi |
| `/settings` | Pilih provider |
| `/keys` | Daftar shortcut |
| `/about` | Tentang Exelyn Babu |
| `/doctor` | Cek environment, dependency, API key |
| `/logs` | Log aktivitas agent |
| `/banner` | Banner EXELYN BABU |
| `/exit` | Keluar |

### Agent & Pipeline

| Perintah | Fungsi |
|---|---|
| `/mode chat\|crew` | Ganti mode |
| `/chat <pesan>` | Paksa jalur chat |
| `/crew [task]` | Jalankan tim multi-agent |
| `/research <topik>` | Riset web real-time |
| `/build <task>` | Pipeline pembuatan kode |
| `/fix <error>` | Pipeline perbaikan error |
| `/automate <task>` | Pipeline automation |
| `/plan <task>` | Minta rencana dulu, tanpa eksekusi tool |
| `/todos` | Todo list agent |
| `/context` | Pemakaian context window |
| `/compact` | Ringkas riwayat sesi |
| `/rollback [id]` | Lihat / pulihkan checkpoint file |
| `/approvals [on\|off\|status]` | Izin otomatis tool tulis/eksekusi |

### Pengetahuan

| Perintah | Fungsi |
|---|---|
| `/learn <file>` | Masukkan PDF/TXT ke RAG |
| `/docs` | Daftar dokumen knowledge base |
| `/memory` | Short-term, long-term, skills, profil |
| `/profile` | Profil user |
| `/read <file>` | Tampilkan isi file |
| `/ls [dir]` | Lihat direktori |

### Tools & Operasional

| Perintah | Fungsi |
|---|---|
| `/tools` | Built-in tools, toolsets, plugin, dan tool Termux:API |
| `/tool <nama> <input>` | Jalankan tool |
| `/toolsets` | Daftar toolset dinamis |
| `/toolset enable\|disable <nama>` | Aktifkan atau matikan toolset |
| `/projects` | Daftar project multi-folder |
| `/project new\|use\|add\|remove\|delete\|info` | Kelola project multi-folder |
| `/skills` | Daftar skill procedural dan bundle |
| `/skill <nama>` | Baca isi skill |
| `/skill install <id\|url>` | Pasang skill dari Skills Hub |
| `/hub` | Katalog Skills Hub |
| `/hub search <query>` | Cari skill |
| `/hub install <id\|url>` | Pasang skill |
| `/cache [clear]` | Statistik dan pembersihan cache |
| `/guardrails` | Guardrail dan statistik turn terakhir |
| `/stats` | Statistik agent |
| `/tasks` | Task queue |
| `/task-add <desc>` | Tambah task |
| `/task-clear` | Hapus task selesai |
| `/daemon start\|stop\|status` | Kontrol daemon task queue |
| `/crew-daemon start\|stop\|status\|log\|add` | Kontrol crew daemon |
| `/update` | Cek dan pasang update |
| `/check-update` | Cek update |
| `/changelog` | Commit terakhir |
| `/provider [id]` | Lihat / ganti provider |
| `/model [role] [model]` | Lihat / ganti model per role |
| `/gateway [telegram\|whatsapp] [start\|stop\|status]` | Kontrol gateway |
| `/setup` | Buka setup wizard di dalam TUI (tanpa keluar ke CLI) |
| `/version` | Versi |

## Fitur

### Persona Exelyn Babu

`agent/system_prompt.js` mendefinisikan identitas, gaya bahasa, batasan, dan instruksi per role. Persona dipakai oleh chatter, tool router, planner, builder, dan task planner. Semua provider (NVIDIA, Groq, OpenRouter, Gemini, OpenAI, Ollama) menerima system prompt.

### Agent loop modern

`orchestrator.js` menjalankan `agent/modern_loop.js`: model memilih tool, tool dieksekusi dengan approval, hasilnya diobservasi, lalu loop berulang sampai jawaban final. `agent/modern_tools.js` menyediakan 98 built-in tool dalam 14 toolset: core, file, terminal, git, web, memory, skills, todo, project, agent, media, utility, cache, dan search. Setiap write/edit membuat checkpoint yang bisa dipulihkan lewat `/rollback`. Context bisa dipantau lewat `/context` dan diringkas lewat `/compact`.

### Project multi-folder

`utils/projects.js` menyimpan project di `memory/projects.json`. Setiap project punya beberapa folder bernama; path ditulis sebagai `@nama/path`, misalnya `read @api/src/index.js`. Folder pertama menjadi workspace utama untuk path relatif biasa. Project aktif dipakai oleh tool, prompt, dan sidebar TUI. CLI juga menerima `node main.js --project <id>`.

### Skills Hub dan autonomous skill creation

`agent/skills.js` menyimpan skill procedural di `skills/<slug>/SKILL.md` dengan frontmatter YAML. `skills/hub.json` adalah katalog, `skills/catalog/` berisi skill bawaan, dan `skills/bundles/` mengelompokkan skill. Agent memakai progressive disclosure: hanya index skill yang masuk prompt; isi lengkap dibaca lewat `skill_view`. Setelah task multi-tool yang berhasil, `autoCreate()` menyimpan prosedur baru sebagai skill `task-*` supaya task serupa berikutnya lebih cepat.

### Guardrails dan cache

`agent/guardrails.js` menghentikan pengulangan tool dengan argumen sama, membatasi kegagalan berulang, dan mendeteksi mode approval interaktif. `agent/cache.js` menyimpan hasil tool read dan prompt memo dengan TTL; write/exec otomatis menginvalidasi cache. `agent/toolsets.js` menyimpan toolset aktif di `memory/toolsets.json` dan bisa diubah dari TUI atau tool `toolset_enable`/`toolset_disable`.

Native tool calls provider NVIDIA bisa diaktifkan dengan `EXELYN_NATIVE_TOOLS=1`; default memakai protokol JSON yang kompatibel dengan semua provider.

### Chat & Pipeline

- **Chat** — percakapan santai, memory-aware, bisa browsing dan RAG.
- **Build** — requirement → planner → thinker → builder → checker.
- **Fix** — researcher + builder untuk error yang membawa kode.
- **Research** — researcher → verifier → summarizer dengan data web.
- **Automation** — planner → builder → checker untuk task otomatis.

### Crew Multi-Agent

PM, Architect, Researcher, Builder, dan QA bekerja dalam satu sesi. Di TUI, setiap pesan agent muncul dengan label dan warna sendiri. Crew juga bisa dijalankan di background lewat crew daemon.

### RAG

`/learn dokumen.pdf` membaca PDF/TXT, memotongnya menjadi chunks, dan menyimpannya di `memory/knowledge.json`. Chunk yang relevan disuntikkan ke prompt chat.

### Memory

- Short-term: percakapan terakhir.
- Long-term: ringkasan task dan fakta.
- Skills: pola task yang pernah berhasil.
- Profil: tone dan preferensi user.

### Tools

Plugin di `tools/plugins/` dimuat otomatis. Termux:API menyediakan SMS, notifikasi, baterai, lokasi, kamera, TTS, clipboard, dan info device. Tool bisa dipanggil lewat chat atau `/tool`.

### Daemon & Gateway

- `daemon.js` memproses task queue di background.
- `crew_daemon.js` memproses crew queue di background.
- `gateway/telegram.js` dan `gateway/whatsapp.js` menghubungkan agent ke chat.
- TUI bisa start/stop/status ketiganya.

### Provider & Model Runtime

- `AI_PROVIDER` dibaca dinamis, jadi `/provider groq` langsung berlaku.
- `MODEL_CHATTER`, `MODEL_BUILDER`, dan role lain bisa diisi lewat `/model` atau `.env`.
- `EXELYN_MODEL` menjadi override global.

## Arsitektur

```
main.js                    entry point: TUI default, --plain fallback
agent/system_prompt.js     persona Exelyn Babu + instruksi per role
orchestrator.js            classifier → decider → pipeline → validator
agent/
  roles/                   chatter, builder, researcher, checker, ...
  crew/                    PM, Architect, Builder, QA, Researcher
  pipeline/                chat, build, fix, research, automation
tui/
  index.js                 launcher
  app.js                   event loop, commands, streaming, sessions
  terminal.js              alt screen, raw mode, resize, cursor
  render.js                pure frame renderer (header, transcript, sidebar, overlays)
  theme.js                 palette, glyphs, background lines
  text.js                  ANSI-aware width, wrap, truncate
  banner.js                5x5 EXELYN BABU wordmark
  input.js                 multi-line editor, history, paste, completion
  commands.js              command registry + palette source
  features.js              wrappers for agent features
  sessions.js              persistent session storage
  capture.js               console capture so logs never break the frame
provider/                  nvidia, groq, openrouter, gemini, openai, ollama, router
tools/                     web, browser, RAG, file, plugins, Termux:API
core/                      memory, emotion, self-awareness, update
gateway/                   Telegram & WhatsApp
```

### Layout responsif

| Lebar terminal | Layout |
|---|---|
| `< 60` | Header 2 baris ringkas, transcript penuh, input penuh |
| `60–103` | Header dengan provider + memory, tanpa sidebar |
| `>= 104` | Sidebar sesi/status + transcript |

Dirender ulang setiap resize. Diuji pada `20x10`, `40x20`, `100x32`, dan `160x50`.

## Konfigurasi

Lihat `.env.example` untuk daftar lengkap. Yang paling penting:

```env
AGENT_NAME=Exelyn Babu
AI_PROVIDER=groq
GROQ_API_KEY=
TELEGRAM_GATEWAY=false
TELEGRAM_BOT_TOKEN=
WA_GATEWAY=false
```

Jangan pernah commit `.env`.

## Update

Dari TUI:

```
/check-update
/update
```

Atau dari shell:

```bash
git pull origin main
npm install
```

## Troubleshooting

**TUI tidak muncul** — pastikan dijalankan di terminal interaktif. Pipe/CI otomatis memakai mode plain.

**`API key belum di-set`** — isi provider key di `.env` atau jalankan `/setup`.

**`sqlite3 not found`** — `pkg install sqlite` di Termux. Memory otomatis fallback ke JSON.

**Crew timeout** — pakai model yang lebih cepat, misalnya `llama-3.1-8b-instant`.

**WhatsApp gateway tidak connect** — `pkg install chromium`.

**Layar berantakan setelah crash** — jalankan `reset` di terminal. TUI selalu mengembalikan cursor dan alternate screen saat keluar normal.

## Testing

```bash
npm test
node main.js --check
```

Test mencakup:

- pengukuran lebar ANSI, wrapping, dan truncation;
- render frame pada ukuran mobile dan desktop tanpa overflow;
- registry perintah dan parsing slash;
- isi persona Exelyn Babu;
- editor multi-key dan paste.

## Changelog

### v1.1.1 — exelyn-auto/free (2026-12-09)

- Model virtual `exelyn-auto/free` dengan fallback otomatis antar-model NVIDIA NIM.
- Setup TUI menyimpan API key dan model ke `.env` otomatis.
- Error dan log disanitasi agar API key tidak bocor.
- Tool calling `thinker` memakai handler NVIDIA yang mendukung fallback.

### v1.1.0 — TUI-first (2026-12-09)

- TUI full-screen baru dengan banner **EXELYN BABU**.
- Layout responsif untuk Termux/Android dan desktop.
- Header, transcript, sidebar, input box, status bar, command palette, overlay.
- Semua fitur lama tersedia dari TUI: chat, build, fix, research, automation, crew, RAG, memory, tools, daemon, gateway, update, setup.
- Persona system prompt Exelyn Babu untuk chatter, tool router, planner, dan builder.
- Streaming token untuk chat.
- Sesi persisten dan riwayat input.
- Provider/model switching tanpa restart.
- Console capture supaya log agent tidak merusak frame.
- Mode plain tetap tersedia lewat `npm run plain`.

### v0.9.1 — Browsing real-time

- BrowserService dengan Cheerio, parallel fetch, cache 30 menit, multi-source synthesis.

### v0.9.0 — Termux:API & Tool Calling

- SMS, notifikasi, foto, TTS, lokasi, baterai, clipboard.
- Tool caller berbasis LLM.
- Builder menyimpan output ke folder `output/`.

## English

Exelyn Babu is a TUI-first AI agent for Termux, Linux, and desktop terminals. It keeps the original modular agent — chat, build, fix, research, automation, multi-agent crew, RAG, long-term memory, Termux:API tools, daemons, and Telegram/WhatsApp gateways — and exposes every capability through a responsive full-screen interface.

```bash
npm install
cp .env.example .env
npm start        # TUI
npm run plain    # legacy CLI
npm run setup    # TUI setup wizard
npm test
```

Press `Ctrl+K` for the command palette, `Ctrl+T` to switch Chat/Crew, `/help` for every command. The persona lives in `agent/system_prompt.js`.

## License

MIT.
