# Exelyn vs OpenHands — Status Perbandingan

Dokumen ini adalah laporan kerja, bukan klaim pemasaran. Sumber pembanding:

- OpenHands Agent Canvas: `ba8bd25e47072573ee5d9fe4b7a189b5c87bc106`
- OpenHands Software Agent SDK: `4328dbc281dc2436c4752ceb86af44690a0706b4`

## Ringkasan

Exelyn sudah memiliki banyak kemampuan setara atau lebih luas untuk penggunaan lokal: TUI, tool registry besar, skills, delegasi, Kanban, memory, autonomy, browser verification, dan runtime Termux/Telegram. Gap terbesar yang sedang ditutup adalah **context integrity** dan **acceptance-aware completion**, karena keduanya menentukan kestabilan tugas panjang.

## Parity yang Sudah Didekati

| Area | OpenHands | Exelyn | Status |
|---|---|---|---|
| Native tool loop | action/observation event | JSON + native loop | Setara secara fungsi |
| Tool-call matching | properti context view | `agent/context_integrity.js` | Baru ditambahkan |
| Observation uniqueness | properti context view | dedupe observasi lama | Baru ditambahkan |
| Fresh read after edit | cached observation diganti | baca ulang setelah write | Baru ditambahkan |
| File search by name | glob/name search | `search_files` mendukung glob | Baru ditambahkan |
| Loop convergence | stuck detector + finish | evidence-complete + auto-final | Baru ditambahkan |
| Memory isolation | conversation/session scoped | short-term + task memory scoped per workspace | Baru ditambahkan |
| Context condensation | LLM summarizing condenser | `agent/condenser.js` | Setara, sudah diperkuat |
| Stuck detection | 5 pola | monologue, repeated, alternating, failure, context | Setara |
| Delegation | child conversation | `delegate_task`, `delegate_parallel` | Setara untuk lokal |
| Skills | AgentSkills + marketplace | 722 skills + BM25 routing | Lebih luas untuk lokal |
| Security | shell parser + risk analyzer | `security_analyzer`, safety rails | Setara untuk lokal |
| Browser verification | browser_use | browser tools + `web_verify` | Setara untuk lokal |
| Targeted verification | agent chooses tests | `impact_tests` otomatis setelah file kode berubah | Lebih ketat untuk lokal |
| Code safety gate | security analyzer | `code_review_gate` memblokir eval/secret/shell-exec pada file yang diubah | Lebih ketat untuk lokal |
| Event sourcing | event-sourced conversation | hash chain di `trace`, `digest`, `fork`, `/replay <id> digest` | Setara untuk replay lokal |
| Action critic | critic mixin | `action_critic` memblokir command destruktif, workspace wipe, dan write di luar workspace | Lebih ketat untuk lokal |
| Model routing | LLM profiles | planning/review memakai `MODEL_DEFAULT`/model kuat; build bisa memakai model cepat | Lebih kuat untuk review lokal |
| Best-of-N | tidak ada pemilihan kandidat otomatis | `EXELYN_BEST_OF_N` menjalankan beberapa kandidat di workspace terisolasi, memverifikasi tiap kandidat, dan menerapkan yang lulus | Lebih kuat untuk tugas sulit |
| Example acceptance tests | tidak otomatis dari teks tugas | `acceptance_tests` membuat dan menjalankan test dari contoh eksplisit sebelum final | Lebih ketat untuk lokal |
| Contract tests dari aturan | tidak otomatis dari teks tugas | `contract_tests` membuat dua pass test dari aturan eksplisit, termasuk edge case dan properti error | Lebih ketat untuk lokal |

## Keunggulan Exelyn untuk Use Case Lokal

1. **TUI-first**: semua fitur bisa dipakai sebagai user tanpa REST/cloud.
2. **Tool registry luas**: 223 tools, termasuk Telegram, Termux, foto, suara, Kanban, autonomy.
3. **Skills banyak**: 722 skills dengan routing BM25, path trigger, dan tool requirement.
4. **Lokal dan murah**: tidak membutuhkan cloud sandbox atau langganan enterprise.
5. **Bahasa Indonesia**: persona dan alur kerja disesuaikan untuk pengguna lokal.
6. **Autonomy lokal**: crew, Kanban, goal, nightly jobs, watchdog.
7. **Verification nyata**: test, browser audit, screenshot, dan evidence ledger.

## Gap yang Masih Terbuka

| Gap | Dampak | Rencana |
|---|---|---|
| Event-sourced conversation | hash chain, digest, dan fork sudah tersedia | selesai; perluas UI replay bertahap |
| Context view manipulation | trim/condense belum sekompleks OpenHands | P1 context integrity sudah berjalan; forced 1.600 char selesai |
| Managed model quality | kualitas jawaban tergantung model | routing planning/review sudah memakai model kuat; kualitas absolut tetap milik model |
| Parallel executor | delegasi paralel lokal sudah ada, belum sekelas cloud | perluas worktree merge dan verifier |
| Plugin ecosystem | OpenHands punya marketplace/plugin | Exelyn punya `plugin_manage`, perluas kompatibilitas |
| SWE-bench harness | belum dijalankan | `benchmarks/swe-local` + `npm run benchmark:swe-local`; 23/23 lokal lulus termasuk hard suite; baseline OpenHands lulus suite awal dan subset hard |

## Tidak Bisa Disamakan Hanya dengan Kode (Berbayar/Platform)

1. **OpenHands Cloud/Enterprise**: hosted sandbox, SSO, audit enterprise, SLA, dan dukungan organisasi adalah layanan berbayar.
2. **Model proprietary kelas atas**: GPT/Claude/Gemini terbaik membutuhkan API berbayar dan kuota; kualitas tidak bisa dijamin hanya dari kode.
3. **SWE-bench 77.6**: angka OpenHands dihasilkan dengan model dan harness tertentu. Perbandingan adil harus memakai model yang sama.
4. **Integrasi hosted**: Slack, Linear, GitHub App, dan automation cloud membutuhkan akun, izin, dan infrastruktur.
5. **Browser cloud berskala besar**: butuh browser remote, CPU, dan jaringan.
6. **Sertifikasi/kepatuhan**: bukan fitur kode; butuh proses organisasi.

## Bukti Pengujian Saat Ini

- `npm test`: 845/845 lulus, 0 gagal.
- `npm run benchmark:intelligence`: 5/5 kasus lulus.
- TUI user-level:
  - Perbaikan bug `math.js` + `node test.js`: lulus, output `TESTS PASS`.
  - Pembuatan project Node.js multi-file + `npm test`: lulus, 6 tes.
  - Tugas baca 8 file + tulis `ringkasan.txt` + verifikasi: selesai 46 detik, file berisi 8 entri.
- Context integrity: 102 pesan menjadi 9 pesan, 11.697 karakter, tanpa orphan tool result.
- Forced context 1.600 karakter: tugas yang sama selesai 46 detik setelah auto-final dan verifikasi file nyata.
- Filename glob: `search_files` menemukan `catatan-*.txt` tanpa mengulang `list_files` yang diblokir.
- Isolasi memori TUI: sesi A menulis `ALPHA` di workspace A; sesi B di workspace B menjawab workspace kosong tanpa menyebut `ALPHA`.
- Project baru TUI: `package.json`, `index.js`, `test.js` dibuat; `npm test` exit 0 dan judge lulus dalam 47 detik.
- Delegasi TUI: subagent membuat `halo.txt` 18 byte; parent memakai hasil itu sebagai bukti dan auto-final, bukan mengulang verifikasi tanpa akhir.
- Kanban: card `kanban.txt` berhasil dibuat, pindah ke review, dan TUI approve memindahkannya ke done; artifact tersimpan.
- Web build: `web_audit` dijalankan otomatis setelah file UI tersimpan; temuan high menolak final, bukan lolos sebagai "Selesai".
- Web visual: `web_verify` browser nyata menghasilkan screenshot 390/768/1440 px dan menemukan overflow 300 px, kontras rendah, serta target sentuh kecil.
- Repair kode TUI: `math.js` diperbaiki, `math.test.js` lulus, final 34 detik.
- Targeted verification: setelah file kode berubah, test terkait dijalankan otomatis; test gagal memblokir final.
- Long goal TUI: 5 file + `ringkasan.txt` + verifikasi isi selesai 53 detik; memory isolation A/B tetap terjaga.
- Local hidden-test benchmark: **23/23** kasus lulus, termasuk hard range/error-code, deep clone, duration, safe JSON, dan template, dengan model `nvidia/nemotron-3.5-super-vl-120b-a12b`.
### Fast-build track

- Exelyn dengan `EXELYN_BUILD_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b` dan review `nvidia/nemotron-3.5-super-vl-120b-a12b` lulus `hard-template` dalam **485 detik** dengan acceptance + contract gate aktif (246 detik tanpa contract gate). Gate menangkap implementasi yang belum lengkap dan memaksa perbaikan sebelum final.
- OpenHands SDK dengan model build yang sama (lightning, tanpa acceptance gate) **tidak menyelesaikan** `hard-template` dalam batas 300 detik.
- Ini bukan klaim same-model parity: ini menunjukkan routing model + acceptance gate membuat model build murah tetap bisa menyelesaikan tugas yang lebih kompleks. Untuk same-model, kedua agent sama-sama lulus suite lokal.

- Best-of-N: pada `hard-range-errors` dengan model lightning dan tanpa contract gate, satu percobaan gagal; `EXELYN_BEST_OF_N=2` memilih kandidat yang lulus hidden verifier dan menerapkannya ke workspace utama.
- Same-model baseline: OpenHands SDK juga lulus suite awal dan hard cases yang diuji. Pada model yang sama, coding berada di sekitar parity. Keunggulan Exelyn yang terukur ada pada verifikasi aturan (dua pass contract tests), keamanan aksi, audit event, routing model, dan fast-build track.
- Vision: `read_image` membaca teks `EXELYN VISION TEST 4821` dari PNG.
- Replay/fork: trace 6 event tampil dan fork membuat sesi baru.
- Policy/trust: `/policy status` dan `/evolution trust` berjalan; trust invalid setelah file protected berubah, sesuai desain.

## Arah Superioritas

Exelyn tidak perlu menang pada semua benchmark publik untuk lebih berguna. Target yang realistis:

1. Lebih stabil pada tugas panjang lokal.
2. Lebih cepat dipakai lewat TUI.
3. Lebih hemat karena tidak memerlukan cloud.
4. Lebih kaya tool lokal untuk kebutuhan Indonesia/Termux/Telegram.
5. Lebih ketat pada verifikasi visual dan bukti.

Untuk benchmark publik, Exelyn harus diuji dengan model yang sama dan harness yang sama; tanpa itu, perbandingan angka tidak adil.
