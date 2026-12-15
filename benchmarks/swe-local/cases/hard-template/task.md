Implementasikan `render(template, data)` di `template.js`.

Dukungan:
- `{{name}}` diganti dengan nilai dari `data.name`; jika tidak ada, hasilnya string kosong.
- `{{#if cond}}...{{else}}...{{/if}}` memilih cabang pertama jika `data.cond` truthy.
- `{{#each items}}...{{/each}}` mengulang isi untuk setiap item; di dalam blok, `{{this}}` adalah item saat ini.
- Blok boleh bersarang.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `render('Halo {{name}}', {name:'Ada'})` → `Halo Ada`
- `render('{{#if ok}}ya{{else}}tidak{{/if}}', {ok:true})` → `ya`
- `render('{{#each items}}[{{this}}]{{/each}}', {items:[1,2]})` → `[1][2]`

Jalankan verifikasi Node.js setelah perubahan.
