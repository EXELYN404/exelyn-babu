---
name: code-review
description: Review perubahan untuk bug, risiko keamanan, regresi, dan maintainability.
tags: [review, quality, security]
version: 1.0.0
author: Exelyn Skills Hub
---

# Code Review

Gunakan sebelum merge atau saat meminta review perubahan.

## Prosedur
1. Baca diff dan tujuan perubahan.
2. Cari bug logika, edge case, dan regresi perilaku.
3. Periksa input tidak tepercaya, secret, path traversal, dan izin.
4. Periksa error handling, resource cleanup, dan kompatibilitas.
5. Nilai test: apakah menguji perilaku nyata atau hanya mock.
6. Beri temuan berprioritas: blocker, penting, nit.

## Verifikasi
- Setiap temuan punya lokasi dan alasan.
- Tidak ada klaim tanpa membaca kode.
