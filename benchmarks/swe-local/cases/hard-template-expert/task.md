Implementasikan `render(template, data)` di `template.js`.

Dukungan:
- Lookup properti bertingkat: `{{user.profile.name}}`, `{{user.admin}}`.
- `{{#if cond}}...{{else}}...{{/if}}` dengan `cond` berupa nama properti atau `this`.
- `{{#each items}}...{{/each}}` dengan `{{this}}` dan `{{@index}}`.
- `{{#each}}` boleh bersarang; `{{this}}` di dalam loop dalam menunjuk item loop dalam.
- Blok boleh bersarang.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `render('{{user.profile.name}}', {user:{profile:{name:'Ada'}}})` → `Ada`
- `render('{{#each rows}}{{#each this}}{{this}}{{/each}};{{/each}}', {rows:[[1,2],[3]]})` → `12;3;`
- `render('{{#each items}}{{#if this.active}}{{this.name}}{{/if}}{{/each}}', {items:[{active:true,name:'A'},{active:false,name:'B'}]})` → `A`
- `render('{{#if user.admin}}{{user.name}}{{else}}guest{{/if}}', {user:{admin:true,name:'Ada'}})` → `Ada`
- `render('{{#each items}}{{@index}}:{{#if this}}{{this}}{{else}}0{{/if}};{{/each}}', {items:[0,2]})` → `0:0;1:2;`

Jalankan verifikasi Node.js setelah perubahan.
