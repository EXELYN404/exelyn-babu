Implementasikan `parseRange(text)` di `range.js`.

Aturan:
- Teks berisi angka tunggal dan rentang `a-b`, dipisah koma.
- Spasi diabaikan.
- Hasil selalu urut naik dan tanpa duplikat.
- Rentang yang tumpang tindih atau bersebelahan digabung menjadi satu rentang.
- Rentang menurun seperti `5-3` harus melempar `Error`.
- Angka boleh negatif; rentang negatif ditulis seperti `-5--1`.
- Angka harus berada di -1000 sampai 1000; di luar itu lempar `Error`.
- Teks kosong menghasilkan array kosong.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `parseRange('1-3,5')` → `[1,2,3,5]`
- `parseRange('')` → `[]`

Jalankan verifikasi Node.js setelah perubahan.
