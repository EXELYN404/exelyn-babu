Implementasikan `deepClone(value)` di `clone.js`.

Aturan:
- Clone objek dan array secara rekursif; hasil tidak berbagi referensi dengan input.
- Clone `Date`, `Map`, dan `Set` sebagai tipe yang sama dengan isi yang di-clone.
- Pertahankan referensi siklik: objek yang menunjuk dirinya sendiri tetap menunjuk hasil clone, bukan input.
- Pertahankan prototype untuk instance class: hasil clone harus `instanceof` class yang sama dan method prototype tetap bekerja.
- Jangan memutasi input.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `deepClone({a:1,b:[2,3]})` → objek baru dengan nilai yang sama
- `deepClone([1,{x:2}])` → array baru dengan nilai yang sama

Jalankan verifikasi Node.js setelah perubahan.
