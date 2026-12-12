<div align="center">

<img src="./assets/banner-tui.svg" alt="EXELYN AGENT — banner TUI" width="472">

# EXELYN BABU

**Agent coding terminal-native yang membuktikan hasil kerjanya.**

Rencanakan, bangun, verifikasi, dan lanjutkan dari satu TUI — di desktop, Termux, atau SSH.

[![Release](https://img.shields.io/github/v/release/EXELYN404/exelyn-babu?style=for-the-badge&logo=github&label=release&color=111111)](https://github.com/EXELYN404/exelyn-babu/releases)
[![Stars](https://img.shields.io/github/stars/EXELYN404/exelyn-babu?style=for-the-badge&logo=github&label=stars&color=111111)](https://github.com/EXELYN404/exelyn-babu/stargazers)
[![Node](https://img.shields.io/badge/node-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-111111?style=for-the-badge)](./LICENSE)

[English](README.md) · [Bahasa Indonesia](README.id.md)

</div>

<p align="center">
  <img src="./assets/tui-preview.png" alt="TUI Exelyn Babu" width="1100">
</p>

## Yang membuatnya berbeda

Sebagian besar agent berhenti saat command selesai. Exelyn dibangun untuk bagian yang sulit: menjaga pekerjaan tetap hidup setelah restart, membuktikan perubahan benar-benar terverifikasi, dan pulih tanpa menghabiskan budget langkah.

- **Otonomi durable.** Job, kartu Kanban, cron, batch, dan subagent disimpan di memori lokal. Restart TUI dan pekerjaan yang mengantre tetap ada; kamu bisa steer, inspeksi, atau batalkan saat berjalan. Output subagent divalidasi terhadap skema JSON sebelum dikembalikan ke parent.
- **Replay dan fork.** `/replay` menggabungkan trace, event job, dan trajectory ke satu timeline. Lompat ke langkah tertentu, inspeksi state, atau fork job baru dari checkpoint itu. `/undo` mengembalikan file; `/redo` menerapkannya lagi.
- **Evidence gate.** Setiap perubahan, verifikasi, dan sumber dicatat. Jawaban final ditolak jika mengklaim sukses setelah verifikasi gagal, audit web masih merah, atau ada file berubah setelah pengecekan terakhir.
- **Konteks repo hybrid.** Auto-context menggabungkan path/simbol, isi file, dan indeks semantik, lalu memilih enam file terbaik. Referensi eksplisit tetap bisa dipakai (`@file:path:10-40`, `@folder:path`, `@diff`, `@staged`, `@url:...`). Output tool lama dipangkas, dan kompaksi terjadi di batas task tanpa kehilangan plan atau bukti.
- **Skill intelligence.** 723 skill kurasi dipilih dengan BM25, trigger task/path, dan filter tool/profile. Prompt hanya memuat ringkasan; `skill_view` dan `invoke_skill` memuat prosedur lengkap saat dibutuhkan, dan `skill_run` menjalankan script pendukung dengan approval.
- **Pekerjaan web terverifikasi.** Task web memakai task frame, audit sumber, dan pengecekan render Chromium di 390/768/1440 px. Gate menahan jawaban final sampai temuan high diperbaiki.
- **Telemetri Telegram live.** Balasan Telegram menampilkan thinking, aktivitas tool, output terminal, dan jawaban final secara streaming dengan edit HTML ter-throttle, reasoning yang bisa dilipat, dan pagination otomatis di bawah batas 4.096 karakter.
- **Cepat dan pulih dengan batas.** Prompt cache, watchdog token pertama, fallback provider, pemangkasan output, dan critic deterministik menjaga turn normal tetap cepat. Recovery dibatasi, butuh bukti baru, dan melaporkan blocker alih-alih looping.
- **Provider-agnostic, local-first.** Provider hosted, Ollama lokal, dan server OpenAI-compatible memakai alur yang sama. Kunci disimpan di vault lokal; sandbox Docker opsional.

## Instalasi

Linux, ChromeOS Linux, dan Termux:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
exelyn-babu --plain   # setup
exelyn-babu           # TUI
```

Pin versi tertentu jika perlu:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v2.17.1/install-v2.17.1.sh | bash
```

Dari source:

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm run setup
npm start
```

Butuh Node.js 20+ dan Git. Docker, Chromium, Ollama, dan Termux:API opsional.

## Update

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
```

Pin versi tertentu jika perlu:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v2.17.1/install-v2.17.1.sh | bash
```

Untuk checkout source:

```bash
npm run update
```

## Pertama kali

`exelyn-babu --plain` membuka wizard setup. Wizard mengambil katalog model terbaru dari provider, menaruh model gratis di atas, menandai model yang mendukung tool, dan menyimpan kunci di vault lokal, bukan di `.env`.

Di dalam TUI, gunakan `/setup` untuk mengganti provider, `/model` untuk mengganti model, dan `/help` untuk daftar perintah lengkap.

## Provider

NVIDIA NIM, Groq, OpenRouter, Google Gemini, GitHub Models, Mistral, Cerebras, Hugging Face, OpenAI, Ollama, dan server OpenAI-compatible memakai loop yang sama. Model gratis dipilih lebih dulu; model berbayar butuh opt-in eksplisit.

Lihat [`.env.example`](./.env.example) untuk semua provider dan variabel.

## Perintah penting

| Perintah | Yang kamu dapat |
| --- | --- |
| `/replay <id> [step N atau fork N]` | Inspeksi run, lompat ke langkah tertentu, atau fork job baru dari checkpoint |
| `/delegate` · `/kanban` · `/cron` · `/batch` | Pekerjaan background durable dengan steering, review, dan concurrency terbatas |
| `/budget` | Batas keras untuk token, biaya, waktu, command, dan tool call |
| `/tests` | Pemilihan test impact-aware dengan preview command yang tepat |
| `/benchmark` | Gate rilis untuk pass rate, latency, dan regresi token |
| `/provider` · `/model` | Katalog live, model gratis di atas, vault kunci lokal |
| `/help` | Referensi perintah lengkap |

## Otomasi komunitas

Set `TELEGRAM_GROUP_ID` lalu jalankan bootstrapper forum yang idempoten sekali:

```bash
npm run telegram:bootstrap
```

ID topik disimpan di `telegram_topics.json`. Isi panduan awal dengan:

```bash
npm run telegram:seed
```

Anggota baru disambut di **👋 Kenalan**, dan bot hanya menjawab pesan grup di **❓ Tanya Jawab**. Kirim pesan ke topik mana pun dengan:

```bash
npm run telegram:publish -- tanya_jawab "Halo komunitas"
```

## Trading Agent (MetaTrader 5)

Mode trading adalah sesi terisolasi: tool, skill, dan prompt MT5 tidak dimuat saat mode mati. Aktifkan dengan `--agent trading`, `/mode trading`, atau `/trading on`, lalu gunakan panel chart MQL5 dan server lokal FastAPI. Panduan lengkap ada di [`docs/trading-agent.md`](./docs/trading-agent.md).

Setup interaktif (disarankan):

```bash
node main.js --setup-trading
# atau
npm run setup:trading
# atau di TUI: /trading setup
```

Wizard menawarkan **Trading AI** (panel + server lokal) atau **Trading Local** (EA offline di MT5), mendeteksi folder MT5, menulis konfigurasi, dan memasang EA tanpa edit `.env` manual. Jika MT5 belum terdeteksi, buka MT5 lalu tekan Enter; wizard memindai ulang otomatis.

Setup manual:

```bash
python -m pip install -r extensions/trading_agent/requirements-mt5.txt
python -m extensions.trading_agent.setup_mt5_panel
node main.js --agent trading
# Windows: install + compile EA otomatis
python -m extensions.trading_agent.install_mt5 --panel
# Cross-device (Windows / Chromebook Linux Wine / macOS)
python -m extensions.trading_agent.setup_mt5_universal
# EA offline 5-pilar tanpa AI/internet
python -m extensions.trading_agent.install_mt5
```

## Keamanan

- Kunci disimpan di `~/.exelyn/providers.json` dengan mode `0600`; environment variable tetap jadi fallback.
- Secret diredaksi dari log dan transcript.
- Write dan eksekusi command bisa memerlukan approval; command destruktif dan eksfiltrasi kredensial ditandai.
- File policy bisa menolak tool, pola command, path, dan kelas risiko. Sandbox Docker opsional.

## Pengembangan

```bash
npm install
npm test
bash scripts/build-release.sh
```

Catatan benchmark dan deployment ada di [`benchmarks/README.md`](./benchmarks/README.md) dan [`deploy/README.md`](./deploy/README.md).

## Lisensi

MIT. Lihat [LICENSE](./LICENSE).
