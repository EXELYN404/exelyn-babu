Tambahkan fungsi `slugify(value)` ke `text.js` dan ekspor bersama `upper`.

Aturan slugify:
- ubah ke huruf kecil;
- ganti satu atau lebih spasi dengan satu tanda `-`;
- ganti setiap karakter selain huruf, angka, dan tanda `-` dengan satu tanda `-`;
- rapikan tanda `-` berulang dan tanda `-` di awal/akhir.

Contoh: `slugify('Hello World!')` menghasilkan `hello-world`; `slugify('  Exelyn  Agent  ')` menghasilkan `exelyn-agent`.

Jalankan verifikasi Node.js setelah perubahan.
