# Exelyn × OpenHands — Rencana Pengembangan Besar

Dokumen ini adalah rencana kerja internal untuk membuat Exelyn lebih pintar, lebih stabil, dan lebih unggul dari OpenHands pada penggunaan nyata di TUI. Fokusnya bukan menyalin kode, tetapi mengambil pola arsitektur yang terbukti, lalu mengadaptasinya ke runtime Node.js Exelyn.

## 1. Referensi Pembanding

Source OpenHands disiapkan di luar repositori Exelyn agar tidak memperbesar repo:

| Referensi | Lokasi lokal | Commit |
|---|---|---|
| OpenHands Agent Canvas | `/workspace/project/openhands-reference` | `ba8bd25e47072573ee5d9fe4b7a189b5c87bc106` |
| OpenHands Software Agent SDK | `/workspace/project/openhands-sdk-reference` | `4328dbc281dc2436c4752ceb86af44690a0706b4` |

Area OpenHands yang menjadi acuan:

- `openhands-sdk/openhands/sdk/context/view/properties/` — tool-call matching, observation uniqueness, batch atomicity, tool-loop atomicity.
- `openhands-sdk/openhands/sdk/context/condenser/` — LLM summarizing condenser, pipeline condenser, hard context reset.
- `openhands-sdk/openhands/sdk/conversation/stuck_detector.py` — pola stuck yang lebih lengkap.
- `openhands-sdk/openhands/sdk/agent/` — agent loop, parallel executor, critic mixin.
- `openhands-tools/openhands/tools/` — file editor, apply patch, terminal, task tracker, delegate, browser, workflow.
- `openhands-sdk/openhands/sdk/security/` — shell parser, risk analyzer, confirmation policy.

## 2. Sasaran Akhir

Exelyn harus unggul pada hal yang bisa dikendalikan oleh kode dan runtime lokal:

1. **Reliability**: tidak putus karena context penuh, tool call tidak berpasangan, atau output terpotong.
2. **Long-horizon intelligence**: menyelesaikan tugas multi-file bertahap tanpa mengulang pekerjaan.
3. **Tool intelligence**: memilih tool yang tepat, memperbaiki argumen rusak, dan memverifikasi hasil.
4. **Memory and skills**: mengingat konteks proyek, bukan percakapan lintas workspace.
5. **Verification**: membuktikan hasil lewat test, browser, screenshot, dan artefak nyata.
6. **Autonomy**: delegasi, Kanban, goal, dan recovery berjalan tanpa interaksi manual yang tidak perlu.
7. **TUI experience**: semua kemampuan bisa dipakai sebagai user nyata, bukan hanya lulus unit test.

Target numerik awal:

- 0 error protokol provider akibat orphan `tool` message pada simulasi 50 turn.
- ≥ 95% tool call valid pada kumpulan argumen adversarial.
- Konteks native turun ≥ 35% pada tugas panjang tanpa kehilangan bukti verifikasi.
- 10/10 skenario TUI user-level lulus.
- Regression suite tetap ≥ 845 pass, 0 fail.
- Waktu penyelesaian tugas benchmark lokal tidak lebih lambat dari baseline Exelyn saat ini.

## 3. Workstream dan Urutan Eksekusi

### P0 — Baseline dan Harness

- [x] Clone OpenHands Agent Canvas dan Software Agent SDK sebagai referensi.
- [x] Buat skrip `scripts/prepare-openhands-reference.sh` untuk menyiapkan ulang referensi.
- [x] Buat benchmark lokal `benchmarks/agent-intelligence/` dengan skenario:
  - context panjang,
  - tool call berpasangan,
  - argumen tool rusak,
  - tugas multi-file,
  - recovery dari test gagal,
  - delegasi paralel,
  - verifikasi web/visual.
- [x] Buat harness TUI berbasis PTY yang menjalankan prompt seperti user dan menyimpan screen log, artefak, dan screenshot.
- [x] Buat benchmark hidden-test `benchmarks/swe-local/` + `scripts/swe-local-bench.js`; 7/7 kasus lulus dengan model yang sama; baseline OpenHands juga 7/7.

### P1 — Context Integrity

Tujuan: tidak ada lagi pesan `tool` tanpa `tool_call`, tidak ada batch tool yang terpotong, dan tidak ada observasi duplikat.

- [x] Modul `agent/context_integrity.js`:
  - `sanitizeToolPairs(messages)`,
  - `trimNativeMessages(messages, maxChars)`,
  - `dedupeObservations(observations)`,
  - `batchKey` untuk tool call dalam satu respons.
- [x] Integrasikan ke `agent/modern_loop.js`.
- [x] Integrasikan ke `agent/condenser.js` agar pemotongan tidak memisahkan action/observation.
- [x] Test: orphan tool, duplicate tool result, batch terpotong, tool call tanpa result.
- [x] Test loop 50 turn dengan fake model yang menghasilkan banyak tool call.

### P1.5 — Loop Convergence dan Tool Recovery

Tujuan: model yang sudah menyelesaikan pekerjaan tidak berputar tanpa akhir, dan kegagalan tool tidak membuat turn berhenti.

- [x] Baca ulang setelah edit dianggap bukti baru, bukan hard stop.
- [x] `search_files` mendukung glob nama file selain pencarian isi.
- [x] Direktif `EVIDENCE COMPLETE` saat deliverable sudah ditulis dan dicek.
- [x] Auto-final deterministik dari bukti setelah recovery/loop berulang, dengan verifikasi file nyata.
- [x] Test: fresh read, evidence hint, auto-final, filename glob.

### P2 — Long-Horizon State

Tujuan: tugas panjang tetap fokus dan tidak mengulang pekerjaan.

- [x] Structured working memory: goal, files, decisions, verification, unresolved errors.
- [x] Evidence ledger yang selalu menang atas ringkasan lama.
- [x] Boundary condensation yang mempertahankan acceptance criteria dan bukti terakhir.
- [x] Goal judge yang memeriksa acceptance criteria, bukan hanya “test lulus”.
- [x] Recovery yang memilih strategi berbeda setelah kegagalan berulang.

### P3 — Tool Intelligence

Tujuan: model memakai tool yang tepat dan tidak macet karena argumen salah.

- [x] Tool routing berbasis intent, file path, dan tool result sebelumnya.
- [x] Schema repair yang mengembalikan pesan koreksi spesifik.
- [x] Deduplikasi hasil tool yang identik.
- [x] Parallel write safety: target file tidak boleh bertabrakan.
- [x] Ringkasan hasil tool besar agar context tidak penuh.

### P4 — Memory and Skill Intelligence

Tujuan: Exelyn memakai pengetahuan proyek dan skill yang relevan.

- [x] Memory terisolasi per workspace; history kosong tidak memutar memori global.
- [x] Skill routing BM25 + path trigger + tool requirement + feedback hasil.
- [x] Preload maksimal 1–3 skill, bukan seluruh katalog.
- [x] Skill outcome tracking: skill yang gagal tidak dipilih lagi tanpa alasan.

### P5 — Verification and Autonomy

Tujuan: hasil tidak diklaim selesai tanpa bukti.

- [x] Evidence gate untuk perubahan file, test, web audit, dan visual.
- [x] Critic yang mendeteksi jawaban “akan saya kerjakan” dan placeholder.
- [x] Delegasi dan Kanban auto-approve dengan commit sebelum review.
- [x] Replay fork dari job maupun trace.
- [x] Blackboard acceptance yang memahami keberadaan fungsi/file, bukan hanya substring.
- [x] Code review gate untuk eval, secret hardcoded, dan shell-exec pada file yang diubah.
- [x] Event sourcing: hash chain, digest, fork, dan `/replay <id> digest`.
- [x] Action critic: blokir command destruktif dan write di luar workspace.
- [x] Model routing: planning/review memakai model kuat; build bisa memakai model cepat.
- [x] Acceptance tests dari contoh eksplisit; final diblokir jika contoh gagal.
- [x] Contract tests dari aturan eksplisit; dua pass (requirements + boundary) dan properti error sebelum final.
- [x] Hard benchmark suite: deep merge, expression parser, chunk, safe/untrusted evaluator, template dasar/advanced/expert, browser spec.
- [x] Targeted impact tests otomatis setelah perubahan file kode; test terkait gagal memblokir final.

### P6 — TUI User-Level Acceptance

Setiap fitur harus diuji sebagai user:

1. [x] Buat project baru dari TUI.
2. [x] Perbaiki bug multi-file dan jalankan test.
3. [x] Delegasikan pekerjaan dan pastikan file hasil ada.
4. [x] Buat kartu Kanban, review, merge, dan pastikan perubahan tidak hilang.
   - [x] TUI add + review; run headless menghasilkan artifact; merge tercakup di `test/autonomy-final.test.js`.
5. [x] Jalankan goal panjang dan pastikan tidak terkontaminasi workspace lain.
6. [x] Uji image/vision dengan teks yang bisa dibaca.
7. [x] Uji web build dan audit visual.
   - [x] Build + `web_audit` statis; `web_verify` browser nyata melaporkan overflow 300 px, kontras, target size, dan screenshot 390/768/1440 px.
8. [x] Uji recovery setelah test gagal.
9. [x] Uji replay/fork.
10. [x] Uji trust kernel dan policy.

- [x] Isolasi memori: sesi A dan B di workspace berbeda tidak saling mewarisi konteks.
- [x] Vision: `read_image` membaca teks `EXELYN VISION TEST 4821` dari PNG.
- [x] Replay: trace 6 event tampil; fork membuat sesi baru.
- [x] Policy/trust: `/policy status` dan `/evolution trust` melaporkan baseline; trust invalid setelah file protected berubah, sesuai desain.
- [x] Long goal: 5 file + `ringkasan.txt` + verifikasi isi selesai 53 detik; memory isolation A/B tetap terjaga.

Setiap skenario menyimpan:
- prompt user,
- screen log,
- artefak file,
- exit code,
- screenshot bila relevan.

### P7 — Comparison Report

Buat laporan `docs/exelyn-vs-openhands.md` yang memisahkan:

- **Parity**: fitur yang bisa disamakan dengan kode.
- **Superiority**: fitur lokal yang lebih baik untuk use case Exelyn.
- **Paid/platform gap**: fitur yang butuh layanan berbayar atau platform pihak ketiga.

## 4. Batas yang Tidak Bisa Disamakan Hanya dengan Kode

Bagian ini dipisahkan agar target tetap jujur:

1. **OpenHands Cloud/Enterprise**: hosted sandbox, SSO, audit enterprise, dan SLA adalah layanan berbayar.
2. **Managed model**: kualitas model proprietary (GPT/Claude/Gemini kelas atas) bergantung pada API berbayar dan kuota.
3. **SWE-bench score 77.6**: angka OpenHands tersebut dihasilkan dengan model dan harness tertentu; perbandingan adil harus memakai model yang sama.
4. **Integrasi hosted**: Slack, Linear, GitHub App, dan automation cloud membutuhkan akun/izin platform.
5. **Browser cloud**: browser remote dan paralel berskala besar membutuhkan infrastruktur.
6. **Kepatuhan dan sertifikasi**: bukan fitur kode; butuh proses organisasi.

Yang tetap bisa dikejar tanpa layanan berbayar:

- context integrity,
- long-horizon state,
- tool routing dan repair,
- memory/skill intelligence,
- verification,
- autonomy lokal,
- TUI workflows,
- benchmark lokal yang reproducible.

## 5. Definition of Done

- Semua workstream P1–P5 punya test unit/integration.
- Semua skenario P6 lulus di TUI nyata.
- Regression suite 845/845 pass, 0 fail.
- Benchmark lokal menunjukkan peningkatan atau setidaknya tidak regresi.
- Comparison report memisahkan parity, superiority, dan paid gap.
- Tidak ada secret yang masuk commit atau log publik.
