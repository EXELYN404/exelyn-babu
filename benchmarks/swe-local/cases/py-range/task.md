Implementasikan `parse_range(text)` di `range.py`.

Aturan:
- Teks berisi angka dan rentang `a-b`, dipisah koma; spasi diabaikan.
- Rentang dengan langkah `a-b/s` menambah `a`, `a+s`, ... sampai maksimal `b`.
- Hasil urut naik, tanpa duplikat; rentang tumpang tindih atau bersebelahan digabung.
- Rentang menurun `5-3` melempar `ValueError`.
- Angka di luar -1000 sampai 1000 melempar `ValueError`.
- Teks kosong menghasilkan list kosong.
- Jangan mengubah nama fungsi.

Contoh:
- `parse_range('1-3,5')` → `[1, 2, 3, 5]`
- `parse_range('')` → `[]`

Jalankan verifikasi Python setelah perubahan.
