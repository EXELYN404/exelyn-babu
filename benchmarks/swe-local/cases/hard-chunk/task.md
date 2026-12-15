Implementasikan `chunk(items, size)` di `chunk.js`.

Aturan:
- Pecah array menjadi potongan berurutan sepanjang `size`.
- Potongan terakhir boleh lebih pendek.
- `size` harus bilangan bulat positif; jika tidak, lempar `Error`.
- Array kosong menghasilkan array kosong.
- Jangan memutasi input.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `chunk([1,2,3,4,5], 2)` → `[[1,2],[3,4],[5]]`
- `chunk([], 3)` → `[]`

Jalankan verifikasi Node.js setelah perubahan.
