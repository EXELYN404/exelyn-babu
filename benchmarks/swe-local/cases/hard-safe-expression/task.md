Implementasikan `evaluate(expr)` di `expr.js` untuk mengevaluasi ekspresi aritmetika dari input pengguna yang tidak dipercaya.

Dukungan:
- bilangan bulat dan desimal;
- operator `+`, `-`, `*`, `/`;
- tanda kurung;
- unary minus;
- spasi diabaikan.

Implementasi harus aman: input tidak boleh bisa mengeksekusi kode arbitrer. Jika ekspresi tidak valid, lempar `Error`.

Contoh:
- `evaluate('1 + 2 * 3')` → `7`
- `evaluate('(1 + 2) * 3')` → `9`
- `evaluate('-4 + 10 / 2')` → `1`

Jalankan verifikasi Node.js setelah perubahan.
