Implementasikan `parseRange(text)` di `range.js`.

Aturan:
- Teks berisi angka dan rentang `a-b`, dipisah koma; spasi diabaikan.
- Rentang dengan langkah `a-b/s` menambah `a`, `a+s`, ... sampai maksimal `b`.
- Hasil urut naik, tanpa duplikat; rentang tumpang tindih atau bersebelahan digabung.
- Rentang menurun `5-3` melempar `RangeError` dengan `message` tepat `"Rentang menurun: 5-3"` dan properti `code` bernilai `"DESCENDING"`.
- Angka di luar -1000 sampai 1000 melempar `RangeError` dengan `message` tepat `"Di luar batas: <angka>"` dan properti `code` bernilai `"OUT_OF_BOUNDS"`.
- Langkah tidak valid (nol, negatif, atau bukan bilangan bulat) melempar `TypeError` dengan `message` tepat `"Langkah tidak valid: <nilai>"` dan properti `code` bernilai `"INVALID_STEP"`.
- Teks kosong menghasilkan array kosong.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `parseRange('1-3,5')` → `[1,2,3,5]`
- `parseRange('')` → `[]`

Jalankan verifikasi Node.js setelah perubahan.
