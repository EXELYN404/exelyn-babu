# Aturan Publikasi

Aturan ini berlaku untuk semua sesi dan semua perubahan di repositori ini.

- Catatan rilis, judul PR, deskripsi PR, issue, dan komentar GitHub harus singkat dan fokus pada produk.
- Jangan menulis kronologi perubahan, daftar file, atau detail implementasi internal di GitHub kecuali diminta.
- Jangan menyebut nama alat atau agent pihak ketiga di konten publik.
- Jangan menambahkan co-author, trailer, atau tanda tangan dari agent pada commit.
- Jangan menampilkan nama alat atau agent pihak ketiga pada banner, dokumentasi publik, atau metadata rilis.
- Gunakan bahasa yang profesional, netral, dan mudah dibaca pengguna.

# Aturan Rilis

- Setelah release baru berhasil dipublikasikan dan asetnya sudah diverifikasi, hapus semua release GitHub dan tag versi sebelumnya. Hanya versi terbaru yang boleh tersisa.
- Jangan menghapus release lama sebelum release baru benar-benar tersedia dan dapat diunduh.
- Jangan menghapus release terbaru atau tag yang sedang menjadi target rilis.
- Jika pembuatan release baru gagal, pertahankan release lama sebagai fallback.
- Jalankan pembersihan tag lokal setelah tag lama dihapus dari remote agar tidak muncul kembali saat push berikutnya.

## ATURAN PUBLIKASI UPDATE BESAR (MAJOR RELEASE PROTOCOL)

Setiap kali Anda menyelesaikan tugas pengembangan pada repositori **Exelyn Agent**, Anda wajib mengevaluasi skala perubahan sebelum melakukan tindakan publikasi apa pun ke Telegram:

### 1. Filter Klasifikasi Perubahan (Ketat)
- **JANGAN PERNAH memposting ke grup Telegram publik** untuk: progres pengembangan harian, perbaikan bug kecil (*bugfix*), *refactoring* internal, perapian kode/UI minor, pembaruan dependensi rutin, atau fitur eksperimental yang belum selesai diuji. Cukup catat perubahan tersebut pada *git commit* lokal.
- **WAJIB memposting otomatis** HANYA JIKA perubahan tergolong **Update Besar (Major / Significant Release)** yang memenuhi minimal salah satu kriteria berikut:
  1. Penambahan fitur utama baru yang berdampak langsung pada pengalaman atau kapabilitas pengguna (contoh: integrasi platform baru, arsitektur *multi-agent* baru, dukungan *engine*/model baru).
  2. Peningkatan performa, efisiensi memori, atau stabilitas inti sistem secara signifikan.
  3. Kenaikan versi rilis resmi tingkat **Major** atau **Minor** (`vX.0.0` atau `vX.Y.0`).
  4. Perintah eksplisit dari pemilik repositori untuk merilis pengumuman.

### 2. Eksekusi Otomatis Saat Terjadi Update Besar
Jika pekerjaan Anda memenuhi kriteria **Update Besar** dan seluruh pengujian/verifikasi telah lulus:
1. Susun teks pengumuman dalam **Bahasa Indonesia** yang profesional dengan mengikuti **Template Pesan Rilis Utama** di bawah ini secara persis.
2. Publikasikan pengumuman tersebut ke topik **`rilis_update`** menggunakan modul `telegram_publisher`.
3. Kirim ringkasan audit teknis menggunakan **Template Log Internal Admin** ke topik **`log_admin`**.

### 3. Standar Template Pesan Telegram (`parse_mode="HTML"`)

#### A. Template Pesan Rilis Utama (Topik: `rilis_update`)
```html
🚀 <b>EXELYN AGENT — RILIS BARU [Versi / Nama Update]</b>


[Paragraf pembuka singkat 1–2 kalimat yang menjelaskan inti pembaruan dan manfaat utamanya bagi pengguna.]


✨ <b>Apa yang Baru:</b>
• <b>[Nama Fitur 1]:</b> [Penjelasan singkat cara kerja dan kegunaannya.]
• <b>[Nama Fitur 2]:</b> [Penjelasan singkat cara kerja dan kegunaannya.]
• <b>[Peningkatan Inti]:</b> [Detail optimasi kecepatan, stabilitas, atau kapabilitas.]


⚡ <b>Cara Menggunakan:</b>
[Instruksi praktis 1-2 kalimat tentang cara mengaktifkan atau memakai fitur baru ini.]


<pre><code class="language-bash">[Contoh perintah CLI atau konfigurasi singkat]</code></pre>


<blockquote expandable><b>📋 Catatan Teknis &amp; Perubahan Sistem</b>
• [Detail perubahan arsitektur atau dependensi]
• [Catatan kompatibilitas atau migrasi jika ada]</blockquote>


💬 Ada pertanyaan atau kendala saat mencoba fitur ini? Silakan diskusikan di topik <b>❓ Tanya Jawab</b>.
Gunakan kode dengan hati-hati.
```

#### B. Template Log Internal Admin (Topik: `log_admin`)
```html
🛡️ <b>LOG ADMIN — DEPLOYMENT &amp; RELEASE AUDIT</b>


• <b>Status:</b> ✅ Berhasil Diverifikasi &amp; Dipublikasikan
• <b>Kategori:</b> Major / Significant Release
• <b>Ringkasan:</b> [Deskripsi teknis 1 kalimat]


📂 <b>File Utama yang Diubah:</b>
• <code>[path/file_1]</code>
• <code>[path/file_2]</code>


⚙️ <b>Hasil Pengujian:</b> [Status unit test / verifikasi runtime]
Gunakan kode dengan hati-hati.
```

# Aturan Engineering Skills, Tools, dan MCP

Aturan ini berlaku untuk semua tugas pengembangan di repositori ini.

## 1. Progressive Disclosure (Anti-Context Overflow)

- DILARANG memuat seluruh isi `SKILL.md` sekaligus ke dalam konteks.
- Saat menerima tugas, cari kata kunci yang relevan di `.agents/skills_index.json`, lalu baca hanya **1 sampai 3 file `SKILL.md`** yang paling relevan sebelum menulis kode.
- Query indeks dengan `jq` atau Python; jangan mencetak seluruh isi indeks.
- `.agents/skill-catalogs/` hanya katalog referensi. Jangan memuatnya otomatis ke prompt.

Contoh query:

```bash
jq -r '.skills[] | select(.priority == 1) | select((.name + " " + .description) | test("refactor"; "i")) | [.name, .path] | @tsv' .agents/skills_index.json
```

## 2. Hierarki Resolusi Konflik

Jika ada nama skill yang sama (misalnya `test-driven-development`):

1. `obra/superpowers` (`priority: 1`) adalah kerangka proses utama.
2. `addyosmani/agent-skills` (`priority: 2`) adalah standar verifikasi kualitas, keamanan, dan rilis.
3. `ciembor/agent-rules-books` (`priority: 3`) adalah standar arsitektur dan desain.
4. Entri katalog (`priority: 9`) hanya fallback jika tidak ada skill kurasi yang cocok.

## 3. Protokol Pemakaian Engineering Tools Wajib

- **Tugas baru / fitur kompleks:** baca dan terapkan `brainstorming` -> `writing-plans` -> `test-driven-development`.
- **Refactoring besar & pemahaman arsitektur:** jalankan `Egonex-AI/Understand-Anything` bersama MCP `git`, `filesystem`, dan `sequential-thinking` untuk memetakan knowledge graph dependensi sebelum mengubah struktur modul, lalu terapkan `clean-code`, `refactoring`, dan `clean-architecture`.
- **Eksekusi & CI/CD:** gunakan lingkungan terisolasi OpenHands (runtime saat ini) untuk menjalankan terminal, menguji build, dan melakukan PR review otomatis.
- **Audit keamanan & pentesting:** sebelum merilis fitur web/API, terapkan `security-and-hardening` dan jalankan `Strix` di lingkungan terisolasi untuk menguji kerentanan dan memvalidasi PoC. Hanya uji target yang diizinkan.
- **Database, GitHub & UI testing:** gunakan MCP `sqlite` (atau `postgres` jika proyek memakainya) untuk inspeksi skema, MCP `github` untuk issue/PR, dan MCP `playwright-browser` untuk verifikasi UI nyata.
- **Penyelesaian tugas:** wajib jalankan verifikasi akhir (`finishing-a-development-branch` dan `code-review-and-quality`), lalu pastikan seluruh unit test dan linter lulus dengan 0 error.

## 4. Lokasi Aset

- `.agents/skills/` - 34 skill kurasi dari tiga repositori utama.
- `.agents/skill-catalogs/` - katalog referensi (jangan dimuat otomatis).
- `.agents/tools/` - `Understand-Anything`, `strix`, `mcp-ext-apps`, `mcp-servers`; runtime OpenHands adalah lingkungan host saat ini.
- `.agents/mcp_config.json` - konfigurasi MCP dengan path absolut.
- `.agents/skills_index.json` - indeks skill; regenerasi dengan `python3 .agents/build_index.py`.

## 5. Keamanan

- Jangan pernah menulis token, API key, atau isi `.env` ke dalam repositori, commit, atau konten publik.
- Gunakan placeholder di `.env.example`; isi nilai sebenarnya hanya di environment.
- Strix dan tool pentest lain hanya boleh dijalankan terhadap target yang memiliki izin eksplisit.

# Proactive Ambient Awareness Protocol

The agent is not reactive by default. `core/ambient_engine/` maintains a Living Project State in the background so the first response can be grounded without a fresh `list_files`, `find_by_name`, or `grep`.

## Runtime Contract

- Zero setup: enabled by default; no env var, command, or installation step is required. The engine starts with the CLI/TUI/server, installs `post-commit` and `post-merge` triggers, and writes `.agents/ambient_state/ambient_snapshot.md` plus `living_graph.db` (SQLite WAL + FTS5).
- Indexing: SHA-256 content hashes and a Merkle root decide what changed. Only changed files are re-parsed. Vendored trees (`node_modules`, `.agents/tools`, `skills/packs`, build/output/cache folders) are excluded.
- Graph: JS/TS/Python symbols, imports, API endpoints, CLI commands, environment variables, TODO/FIXME markers, and a feature registry are queryable in milliseconds.
- Injection: `orchestrator.run()` calls the context injector before the model and places `[AMBIENT_PROJECT_STATE]` in the prompt. The block includes the current snapshot, FTS hits, recent activity, and open items. The first turn waits for the snapshot to be ready (up to 5 seconds); if the daemon cannot start, the engine falls back to an in-process indexer automatically.
- Rule: if the answer is certainly in `[AMBIENT_PROJECT_STATE]`, answer directly and instantly. Use file readers only for edits or line-level details not covered by the snapshot. The same rule is included in every injected block.
- Lifecycle: the daemon uses `.agents/ambient_state/ambient.pid`, a status file, a heartbeat, and restart-on-failure. Only one process may hold the PID lock.

## Optional Diagnostics

These commands are not required for normal use; the engine runs automatically.

```bash
node main.js ambient status
node main.js ambient start
node main.js ambient stop
node main.js ambient scan
node main.js ambient context "fitur apa saja yang sudah ada?"
```

Set `EXELYN_AMBIENT=0` to disable. Set `EXELYN_AMBIENT_DEBOUNCE_MS` (default 750) to tune debounce. State is local and ignored by git.
