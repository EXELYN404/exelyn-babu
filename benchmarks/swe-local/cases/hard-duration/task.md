Implementasikan `formatDuration(ms)` di `duration.js`.

Aturan:
- Bulatkan `ms` ke detik terdekat; pecahan 0,5 detik atau lebih dibulatkan ke atas.
- Kurang dari 1 detik setelah pembulatan menghasilkan `"0s"`.
- Gunakan unit `d`, `h`, `m`, `s`; hanya tampilkan unit yang nilainya bukan nol.
- Urutan unit dari besar ke kecil, dipisah satu spasi.
- Nilai negatif diberi awalan `-` dan dibulatkan berdasarkan nilai absolut.
- Tidak ada batas atas; hari boleh lebih dari 1.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `formatDuration(3661000)` → `"1h 1m 1s"`
- `formatDuration(90061000)` → `"1d 1h 1m 1s"`

Jalankan verifikasi Node.js setelah perubahan.
