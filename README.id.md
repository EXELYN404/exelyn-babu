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

## Kapabilitas diferensial

README ini sengaja hanya memuat kapabilitas yang bukan perilaku standar agent terminal. Katalog chat, daftar provider generik, dan daftar perintah biasa tidak dimasukkan.

Exelyn memperlakukan otonomi sebagai masalah bukti: setiap aksi mahal punya dry-run, bukti, dan gerbang eksplisit sebelum mengubah kode, membuka pull request, melakukan rollback, atau mempromosikan kandidat.

Komunitas: [Telegram](https://t.me/exelynagentcommunity)

### Hyper-Autonomy Engine
Routing lokal selalu aktif mengklasifikasikan setiap turn dan memilih fast, shadow, swarm, atau discovery. Router learning mencatat hasil per mode dan merekomendasikan mode yang lebih aman tanpa menurunkan pekerjaan high-risk. Promosi berat tetap fail-closed dan dibatasi budget.

### Causal incident replay
Saat CI atau produksi gagal, Exelyn bisa melakukan binary search rentang commit, me-replay commit penyebab secara terisolasi, dan menghasilkan regression test sebelum fix diizinkan. Hasilnya adalah jejak root-cause, bukan patch tebakan.

### Flake Court
Test yang dijalankan berulang diklasifikasikan sebagai stabil, flaky, atau gagal nyata. Test flaky bisa dikarantina dengan bukti; kegagalan nyata lanjut ke jalur perbaikan. Ini mencegah fix palsu akibat test nondeterministik.

### Behavioral drift dan mutation lab
Snapshot karakterisasi mendeteksi perubahan perilaku yang tidak tertangkap test biasa. Mutation score mengekspos test lemah, dan penguatan test hanya berjalan dengan `apply` plus callback eksplisit.

### Hypothesis tournament
Untuk bug sulit, beberapa hipotesis diuji dan diperingkat berdasarkan bukti serta keyakinan. Hanya hipotesis yang bertahan yang boleh menghasilkan patch, sehingga debugging tidak berhenti pada satu tebakan.

### Autonomous experiment lab
Dua atau lebih varian diukur dengan metrik berbobot, seperti kecepatan, memori, error, dan biaya token. Promosi membutuhkan pemenang terukur dan gerbang eksplisit.

### Cross-repo contract agent
Saat API, schema, atau format data berubah, Exelyn menemukan dependen yang terdampak, menjalankan contract check, dan bisa membuka PR terkoordinasi hanya dengan approval.

### Self-model calibration
Agent menilai kalibrasi keyakinannya sendiri dengan Brier score dan meminta approval saat keyakinan rendah atau kalibrasinya buruk. Otonomi tumbuh hanya ketika model bisa memprediksi keberhasilannya sendiri.

### Autonomous on-call
Error rate, latency, dan usia deploy digabung menjadi penilaian insiden. Deploy terbaru bisa memicu rekomendasi rollback, tetapi rollback hanya berjalan lewat gerbang eksplisit.

### Executable docs doctor
Blok kode di dokumentasi diekstrak dan dijalankan. Contoh yang rusak menjadi kegagalan test, bukan prosa usang.

### Environment drift healer
Nilai Node, konfigurasi, lockfile, permission, atau runtime yang diharapkan dan aktual dibandingkan. Drift aman hanya bisa diperbaiki dengan `apply`; drift ambigu dilaporkan untuk keputusan manusia.

### Delivery autopilot
CI gagal → log → fix → verify → push/PR opsional. Push dan pembuatan PR membutuhkan `allowPush`/`allowPr`; default-nya dry-run.

### Canary dan dependency audit
Health baseline dan current dibandingkan sebelum promosi; rollback membutuhkan gerbang eksplisit. Temuan dependency menjadi rencana remediasi terfilter severity, bukan upgrade senyap.

### Evidence-first safety
Semua operasi lanjutan default-nya read-only atau dry-run. Perubahan kode, rollback, PR, repair, dan promosi membutuhkan `apply` plus callback eksplisit. Signed proof, budget gate, dan shadow promotion fail-closed tetap berada di alur.

## Perintah untuk lapisan baru

| Perintah | Kemampuan |
| --- | --- |
| `/hyper` | Route, learning, rencana delivery, memory, audit docs, dan ringkasan ops lanjutan |
| `/hyper learning` | Pembelajaran success dan latency per mode |
| `/hyper delivery <command>` | Rencana perbaikan CI dan delivery dalam dry-run |
| `/hyper memory` | Preview deduplikasi dan pemadatan memori |
| `/hyper docs` | Audit path dokumentasi |
| `/hyper ops` | Operasi lanjutan: incident, flake, drift, hypothesis, experiment, contract, calibration, on-call, docs, environment |

Operasi lanjutan juga tersedia lewat `POST /api/hyper/ops` dan tool `hyper_autonomy` dengan `action: "ops"`.

## Instalasi

Linux, ChromeOS Linux, dan Termux:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
exelyn-babu --plain   # setup
exelyn-babu           # TUI
exelyn-babu --web     # Web Workbench
```

Pin versi tertentu jika perlu:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v2.23.10/install-v2.23.10.sh | bash
```

Dari source:

```bash
git clone https://github.com/EXELYN404/exelyn-babu.git
cd exelyn-babu
npm install
cp .env.example .env
npm run setup
npm start             # TUI
npm run web           # Web Workbench (background)
```

Butuh Node.js 20+ dan Git. Docker, Chromium, Ollama, dan Termux:API opsional.

## Update

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/latest/download/install.sh | bash
```

Pin versi tertentu jika perlu:

```bash
curl -fsSL https://github.com/EXELYN404/exelyn-babu/releases/download/v2.23.10/install-v2.23.10.sh | bash
```

Untuk checkout source:

```bash
npm run update
```

## Komunitas

Gabung komunitas Telegram untuk rilis, demo, dan catatan implementasi: [t.me/exelynagentcommunity](https://t.me/exelynagentcommunity)

#AI #AIAgents #AutonomousAgents #AgenticAI #AIAutomation #LLM #CodingAgent #DevTools #DevOps #SRE #AIOps #CICD #CodeReview #Observability #Testing #SelfHealing #IncidentResponse #OpenSource #Linux #Termux #NodeJS #MCP #BuildInPublic

## Lisensi

MIT. Lihat [LICENSE](./LICENSE).

## Tentang Exelyn Research

**EXELYN BABU** dikembangkan oleh **Exelyn Research**, organisasi riset dan rekayasa AI independen yang membangun agen otonom yang memverifikasi hasil kerjanya sendiri serta infrastruktur perangkat lunak yang mampu memulihkan diri.

- **Riset & Artikel:** Baca catatan pengantar kami di [Medium](https://exelynresearch.medium.com/exelyn-research-moving-beyond-prompt-driven-ai-to-self-verifying-autonomous-systems-5a172bfcce78) dan [Dev.to](https://dev.to/exelyn-research/exelyn-research-moving-beyond-prompt-driven-ai-to-self-verifying-autonomous-systems-4dm0).
- **Komunitas:** Bergabung dalam diskusi kami di [Telegram](https://t.me/exelynagentcommunity).
