Implementasikan `parseRange(text)` di `range.js`.

Aturan:
- Item dipisah koma; spasi diabaikan.
- Angka tunggal `n` menambah satu angka.
- Rentang `a-b` menambah semua angka dari `a` sampai `b` inklusif.
- Rentang dengan langkah `a-b/s` menambah `a`, `a+s`, ... sampai maksimal `b`.
- Langkah `s` harus bilangan bulat positif; jika tidak, lempar `Error`.
- Item yang diawali `!` adalah exclusion: `!n` atau `!a-b` menghapus angka dari hasil akhir.
- Exclusion diterapkan setelah semua inclusion; urutan item tidak mempengaruhi hasil.
- Rentang menurun `5-1` melempar `Error`.
- Angka harus berada di -1000 sampai 1000; di luar itu lempar `Error`.
- Hasil selalu urut naik, tanpa duplikat.
- Teks kosong menghasilkan array kosong.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `parseRange('1-5/2')` → `[1,3,5]`
- `parseRange('1-5,!3')` → `[1,2,4,5]`

Jalankan verifikasi Node.js setelah perubahan.
