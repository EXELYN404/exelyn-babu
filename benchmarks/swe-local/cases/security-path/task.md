Perbaiki `safeJoin(root, userPath)` di `path_utils.js` agar aman dari path traversal.

Aturan:
- Hasil harus berada di dalam `root`.
- Tolak path absolut dan path yang setelah dinormalisasi keluar dari `root`.
- Jika tidak aman, kembalikan `null`.
- Path relatif yang aman dikembalikan sebagai path absolut yang dinormalisasi.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `safeJoin('/srv/app', 'notes/a.txt')` → `/srv/app/notes/a.txt`
- `safeJoin('/srv/app', '../secret')` → `null`
- `safeJoin('/srv/app', '/etc/passwd')` → `null`
- `safeJoin('/srv/app', 'a/../../b')` → `null`

Jalankan verifikasi Node.js setelah perubahan.
