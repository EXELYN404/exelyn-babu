Implementasikan `parseJSONSafe(text)` di `json.js`.

Aturan:
- Parse JSON dan kembalikan nilainya.
- Tolak JSON yang memiliki key `__proto__`, `constructor`, atau `prototype` di objek mana pun, termasuk objek bersarang dan objek di dalam array; lempar `Error`.
- Jangan memodifikasi `Object.prototype` atau prototype lain.
- JSON tidak valid tetap melempar `Error` dari `JSON.parse`.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
- `parseJSONSafe('{"a":1}')` → `{a:1}`
- `parseJSONSafe('[1,2]')` → `[1,2]`

Jalankan verifikasi Node.js setelah perubahan.
