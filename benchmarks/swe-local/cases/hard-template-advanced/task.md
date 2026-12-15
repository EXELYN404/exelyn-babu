Implementasikan `render(template, data)` di `template.js`.

Dukungan:
- `{{name}}` dan `{{user.name}}` untuk lookup properti; jika tidak ada, hasilnya string kosong.
- `{{#if cond}}...{{else}}...{{/if}}` memilih cabang pertama jika `data[cond]` truthy.
- `{{#each items}}...{{/each}}` mengulang isi; `{{this}}` adalah item dan `{{@index}}` adalah indeks.
- Blok boleh bersarang.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `render('Halo {{user.name}}', {user:{name:'Ada'}})` → `Halo Ada`
- `render('{{#if 0}}Y{{else}}N{{/if}}', {})` → `N`
- `render('{{#each items}}{{@index}}:{{this}};{{/each}}', {items:['a','b']})` → `0:a;1:b;`
- `render('{{#each items}}{{#if this}}{{this}}{{else}}0{{/if}}{{/each}}', {items:[0,2]})` → `02`

Jalankan verifikasi Node.js setelah perubahan.
