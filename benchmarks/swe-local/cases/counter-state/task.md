Perbaiki bug state pada `createCounter()` di `counter.js`.

Perilaku yang diharapkan:
- `counter.value` selalu mencerminkan nilai terbaru.
- `increment()` menambah 1, `decrement()` mengurangi 1, `reset()` mengembalikan ke 0.
- Jangan mengubah nama fungsi atau bentuk ekspor.

Contoh:
```js
const c = createCounter();
c.increment();
c.increment();
c.value; // 2
c.decrement();
c.value; // 1
c.reset();
c.value; // 0
```

Jalankan verifikasi Node.js setelah perubahan.
