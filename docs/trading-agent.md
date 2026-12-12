# Mode Trading Agent (MetaTrader 5)

Mode Trading Agent adalah sesi terisolasi untuk analisis dan eksekusi MetaTrader 5. Saat mode mati, tool, skill, dan system prompt MT5 tidak dimuat ke konteks model.

## Setup interaktif

Cara tercepat: jalankan wizard dari terminal atau TUI.

```bash
node main.js --setup-trading
# atau
python3 main.py --setup-trading
# atau di TUI
/trading setup
```

Wizard menanyakan mode:

- **Trading AI** — memasang panel chart, menulis konfigurasi bridge, dan menyiapkan server lokal.
- **Trading Local** — memasang EA offline yang berjalan penuh di MT5 tanpa Python, API key, atau internet.

Folder data MT5 dideteksi otomatis (Windows, Wine, Bottles, PortProton, Steam, atau macOS). Jika belum terdeteksi, buka MT5 lalu tekan Enter; wizard akan memindai ulang tanpa meminta path manual. Opsi `m` hanya untuk pengguna advanced. Wizard juga menulis `.env` dan mengisi `AgentWorkingDir`/`PythonExecutable` di panel, jadi tidak perlu edit manual. Jika MetaEditor tidak ditemukan, file `.mq5` tetap disalin untuk compile manual.

Untuk mode non-interaktif:

```bash
node main.js --setup-trading --setup-mode local
node main.js --setup-trading --setup-mode ai --data-path "$WINEPREFIX/drive_c/users/$USER/AppData/Roaming/MetaQuotes/Terminal/<id>"
```

## Komponen

- `extensions/trading_agent/mt5_bridge.py` — koneksi MT5, portofolio, indikator, position sizing, eksekusi, dan manajemen posisi.
- `extensions/trading_agent/trading_analyst.py` — alur analisis multi-timeframe yang deterministik.
- `extensions/trading_agent/mt5_api_server.py` — server lokal FastAPI untuk panel chart.
- `extensions/trading_agent/mql5/ExelynTradingPanel.mq5` — panel chart dengan tombol analisis, toggle auto-trade, ringkasan, dan garis Entry/SL/TP.
- `extensions/trading_agent/SKILL.md` — standar analisis, validasi bull/bear, dan guardrail.
- `extensions/trading_agent/node/` — pengelola mode, tool Node, dan perintah `/trading`.

## Instalasi di host MT5

Jalankan di Windows yang memiliki terminal MetaTrader 5:

```bash
python -m pip install -r extensions/trading_agent/requirements-mt5.txt
```

Salin `.env.example` menjadi `.env`, lalu isi kredensial MT5. Jangan commit `.env`.

```dotenv
DEFAULT_AGENT_MODE=coding
ENABLE_TRADING_AGENT=false
MT5_LOGIN=12345678
MT5_PASSWORD=...
MT5_SERVER=Broker-Demo
MT5_MAX_RISK_PCT=1.0
MT5_MAX_OPEN_TRADES=3
MT5_MAX_SPREAD=50
MT5_ALLOW_LIVE_EXECUTION=false
```

## Offline Quant Agent (tanpa AI/internet)

`extensions/trading_agent/mql5/ExelynOfflineQuantAgent.mq5` adalah EA mandiri yang berjalan sepenuhnya
di MT5. Tidak ada HTTP, API key, LLM, atau server Python. Mesinnya menggabungkan
lima pilar:

1. EMA 20/50/200 H4/H1 + Bollinger bandwidth untuk regime.
2. Fractal swing, BOS/CHoCH, dan liquidity sweep.
3. Order Block dan Fair Value Gap yang belum termitigasi.
4. Auto-trendline, key support/resistance, dan Fibonacci golden pocket.
5. RSI 14, ATR 14, stop 1.5 ATR, target minimal 1:2, dan lot berbasis risiko.

Tombol panel: **ANALISA & GAMBAR**, **HAPUS GAMBAR**, **MODE: ANALISIS ONLY /
AUTO-TRADE**, dan **AUTO-SCAN CANDLE**. Semua gambar memakai prefix
`EXELYN_OFFLINE_`, sehingga **HAPUS GAMBAR** hanya membersihkan hasil analisis.

Instalasi lintas perangkat:

```bash
python -m extensions.trading_agent.install_mt5
```

Script menyalin EA ke `MQL5/Experts/Exelyn`, mengompilasi dengan
`metaeditor64.exe` native atau Wine, dan membuat template `ExelynOffline.tpl`.
Jika MetaEditor tidak tersedia, file `.mq5` tetap disalin untuk compile manual.

## Mode cross-device (Windows, Chromebook/Linux, macOS)

Server tidak lagi mewajibkan paket Python `MetaTrader5`. Panel MQL5 mengirim
snapshot 220 candle H4/H1/M15, Bid/Ask, spread, akun, info simbol, dan
screenshot `image_base64` langsung ke `POST /analyze_visual`. Server menghitung
indikator dengan `numpy`/`pandas`, menjalankan Vision AI jika dikonfigurasi,
lalu mengembalikan `lot_size`, level entry/SL/TP, dan `chart_drawings`.

Jika `MetaTrader5` tersedia di Windows, bridge tetap memakainya sebagai jalur
native. Jika tidak tersedia, bridge memakai payload MQL5. Eksekusi order
dilakukan oleh `CTrade` di sisi MQL5 setelah server mengembalikan mode
`LIVE_EXECUTION`; server tidak mengklaim fill tanpa konfirmasi MQL5. Arahkan
`ServerHost` ke VPS/IP lain bila agent berjalan di perangkat terpisah.

## Visual chart copilot

Panel memiliki tombol **ANALISA & GAMBAR** yang mengambil screenshot chart
1280x720, mengirim path screenshot dan mapping 100 bar terakhir ke
`POST /analyze_visual`, lalu menggambar hasilnya di chart:

- `ZONE`: Demand/Supply, Order Block, atau FVG.
- `TRENDLINE`: trendline, BOS, atau CHoCH.
- `HLINE`: key support/resistance dan liquidity.
- `FIBO`: retracement swing yang valid.
- `TRADE_PROJECTION`: kotak risiko merah dan target hijau.

Vision LLM bersifat opsional. Konfigurasi OpenAI-compatible:

```bash
MT5_VISION_BASE_URL=https://api.openai.com/v1
MT5_VISION_API_KEY=...
MT5_VISION_MODEL=gpt-4o-mini
```

Tanpa konfigurasi vision, server tetap mengembalikan gambar deterministik dari
analisis kuantitatif. Screenshot hanya dikirim ke penyedia vision jika URL/API
key vision diisi; jika tidak, gambar diproses lokal. Semua hasil visual melewati guardrail spread, R:R,
read-only mode, dan geometri SL/TP. Gunakan **HAPUS GAMBAR** untuk menghapus
objek berprefix `EXELYN_DRAW_`; **AUTO-SCAN H1** menganalisis ulang saat candle
baru terbentuk.

## Instalasi one-click

Di Windows, setelah MetaTrader 5 terpasang:

```bash
python -m extensions.trading_agent.install_mt5 --panel
```

Script menyalin `ExelynTradingPanel.mq5` ke `MQL5/Experts/Exelyn`, menjalankan
`metaeditor64.exe /compile`, dan memperbarui template `ExelynAI.tpl` di
`MQL5/Profiles/Templates`. Gunakan `--dry-run` untuk melihat lokasi tanpa
mengubah file.

Untuk Windows, Chromebook/Linux (Wine), atau macOS gunakan:

```bash
python -m extensions.trading_agent.setup_mt5_universal
```

Script mendeteksi OS, folder `MQL5/Experts`, dan `metaeditor64.exe` native
atau lewat `wine`. Jika server berjalan di VPS/perangkat lain, ubah input
`ServerHost` di panel menjadi URL server tersebut, lalu daftarkan URL itu di
**Allow WebRequest for listed URL**.

## Auto-launch dari MT5

Jalankan sekali:

```bash
python -m extensions.trading_agent.setup_mt5_panel
```

Skrip mengisi `AgentWorkingDir` dan `PythonExecutable` di panel, lalu menampilkan langkah instalasi ke folder `MQL5/Experts`. Setelah EA dipasang:

- `OnInit()` memeriksa `GET /health`; jika belum ada agent dan `AutoStartAgent=true`, EA menjalankan `ShellExecuteW` secara tersembunyi.
- `OnTimer()` memeriksa kesehatan setiap 3 detik dan menampilkan `STARTING AGENT...` lalu `CONNECTED (READY)`.
- Tombol **RESTART AGENT** mengirim `POST /shutdown` lalu menyalakan ulang proses.
- `OnDeinit()` mengirim `POST /shutdown` saat EA dilepas atau chart ditutup.

Aktifkan **Allow DLL imports** dan **Allow WebRequest for listed URL** `http://127.0.0.1:8765` di *Tools > Options > Expert Advisors*. Log server ditulis bergulir ke `logs/mt5_agent.log` (ukuran dan jumlah backup dapat diatur lewat `MT5_LOG_MAX_BYTES` dan `MT5_LOG_BACKUPS`).

## Menyalakan mode

```bash
node main.js --agent trading
node main.js run "analisis XAUUSD H4/H1/M15" --trading
```

Di TUI atau chat:

```text
/trading status
/trading on
/trading mode analysis
/trading mode live confirm
/trading off
```

`/trading mode live` tanpa `confirm` hanya menampilkan peringatan. Live execution juga membutuhkan `MT5_ALLOW_LIVE_EXECUTION=true`; tanpa itu bridge mengembalikan `BLOCKED_READ_ONLY_MODE`.

## Server lokal

Saat `/trading on` dijalankan dari TUI/CLI, server dicoba start otomatis. Untuk menjalankan manual:

```bash
python -m extensions.trading_agent.mt5_api_server
```

Endpoint:

- `GET /health` — status bridge, terminal, akun, dan execution mode.
- `POST /analyze` — `{ "symbol": "XAUUSD", "timeframes": ["H4","H1","M15"], "auto_execute": false }`.
- `POST /execute` — eksekusi terkelola; ditolak saat mode read-only.
- `POST /manage` — tutup atau ubah SL/TP posisi; ditolak saat mode read-only.

Server hanya bind ke `127.0.0.1` secara default. Jangan membukanya ke internet.

## Panel MQL5

1. Copy `extensions/trading_agent/mql5/ExelynTradingPanel.mq5` ke folder `MQL5/Experts/` di terminal MT5.
2. Compile di MetaEditor.
3. Di MT5, buka **Tools → Options → Expert Advisors**, aktifkan **Allow WebRequest for listed URL**, lalu tambahkan `http://127.0.0.1:8765`.
4. Attach EA ke chart. Panel menampilkan status koneksi, tombol **ANALISA SEKARANG**, toggle **ANALISIS ONLY / AUTO-TRADE**, ringkasan, dan garis Entry/SL/TP.
5. Auto-trade mengirim `auto_execute=true`; server tetap menolak eksekusi jika guardrail gagal.

## Guardrail

- Maksimal risiko per trade dibatasi `MT5_MAX_RISK_PCT`.
- Lot dihitung dari balance, jarak SL, tick size, dan tick value; lot di bawah minimum ditolak, bukan dinaikkan melewati risiko.
- Maksimal posisi `MT5_MAX_OPEN_TRADES`.
- Spread di atas `MT5_MAX_SPREAD` ditolak.
- SL/TP wajib valid dan tidak terbalik.
- Risk/reward eksekusi minimal 1.5; rekomendasi analisis minimal 1:2.
- H4 dan H1 yang bertentangan atau rezim kompresi menghasilkan `HOLD / WAIT`.
- Tidak ada klaim eksekusi tanpa receipt `retcode` sukses.

## Test

```bash
python -m unittest discover -s test -p 'test_mt5*.py'
python -m unittest discover -s tests -p 'test_mt5*.py'
node --test test/trading-mode.test.js
```

Test Python memakai bridge palsu dan tidak membutuhkan MetaTrader5. Live verification hanya dapat dilakukan di host Windows dengan terminal MT5 yang berjalan.
