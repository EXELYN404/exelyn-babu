---
name: systematic-debugging
description: Debug kegagalan dengan reproduksi, isolasi penyebab, perbaikan minimal, dan verifikasi.
tags: [debugging, reliability, engineering]
version: 1.0.0
author: Exelyn Skills Hub
---

# Systematic Debugging

Gunakan saat ada error, test gagal, build rusak, atau perilaku tidak sesuai harapan.

## Prosedur
1. Reproduksi kegagalan dengan perintah atau langkah paling kecil.
2. Baca error dan stack trace; catat file, baris, dan kondisi pemicu.
3. Isolasi penyebab dengan hipotesis yang bisa diuji, bukan menebak.
4. Perbaiki akar masalah dengan perubahan minimal.
5. Jalankan ulang test yang gagal dan test terkait.
6. Laporkan penyebab, perbaikan, dan cara memverifikasi.

## Verifikasi
- Test yang sebelumnya gagal sekarang lulus.
- Tidak ada test lain yang rusak.
- Perubahan tidak menutupi error dengan `catch` kosong.
