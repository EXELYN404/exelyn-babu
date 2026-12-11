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
