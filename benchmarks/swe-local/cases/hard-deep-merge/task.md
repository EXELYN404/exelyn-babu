Implementasikan `deepMerge(base, patch)` di `merge.js`.

Aturan:
- Gabungkan objek biasa secara rekursif.
- Array diganti utuh, bukan digabung per elemen.
- `undefined` diabaikan.
- `null` menghapus key dari hasil.
- Jangan memutasi `base` atau `patch`.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `deepMerge({a:1,b:{c:2,d:3}}, {b:{c:4},e:5})` → `{a:1,b:{c:4,d:3},e:5}`
- `deepMerge({a:[1,2]}, {a:[3]})` → `{a:[3]}`
- `deepMerge({a:1,b:2}, {b:null})` → `{a:1}`

Jalankan verifikasi Node.js setelah perubahan.
