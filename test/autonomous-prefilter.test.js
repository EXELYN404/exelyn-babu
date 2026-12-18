'use strict';

const test = require('node:test');
const assert = require('node:assert');

const prefilter = require('../core/autonomous/prefilter');

test('prefilter: build gagal lolos dengan urgensi medium', () => {
  const result = prefilter.evaluate({ type: 'notification', app: 'GitHub', title: 'CI build failed', body: 'job #42 failed' });
  assert.equal(result.pass, true);
  assert.equal(result.urgency, 'MEDIUM');
  assert.ok(result.score >= 3);
});

test('prefilter: OTP dan promo disaring tanpa memanggil model', () => {
  assert.equal(prefilter.evaluate({ type: 'notification', title: 'Kode OTP 123456' }).pass, false);
  assert.equal(prefilter.evaluate({ type: 'notification', title: 'Promo diskon 50%' }).pass, false);
  assert.equal(prefilter.evaluate({ type: 'notification', app: 'Spotify', title: 'Now playing' }).pass, false);
});

test('prefilter: pesan dari aplikasi chat tetap lolos', () => {
  const result = prefilter.evaluate({ type: 'notification', app: 'WhatsApp', title: 'Pesan baru', body: 'Tolong cek laporan hari ini' });
  assert.equal(result.pass, true);
  assert.equal(result.urgency, 'MEDIUM');
});

test('prefilter: path vendor diabaikan', () => {
  assert.equal(prefilter.evaluate({ type: 'file', path: '/w/node_modules/x/index.js' }).pass, false);
  assert.equal(prefilter.evaluate({ type: 'file', path: '/w/.git/HEAD' }).pass, false);
});

test('prefilter: perubahan log skor rendah tidak memanggil model', () => {
  const result = prefilter.evaluate({ type: 'file', path: '/w/logs/app.log', action: 'change' });
  assert.equal(result.pass, false);
});

test('prefilter: nama folder rilis tidak memicu aturan deploy', () => {
  const result = prefilter.evaluate({ type: 'file', path: '/w/release/app.js', action: 'change' });
  assert.equal(result.hits.includes('deploy'), false);
  assert.equal(result.pass, false);
});

test('prefilter: direktori internal EXELYN diabaikan', () => {
  for (const file of ['/w/memory/sessions/a.json', '/w/logs/app.log', '/w/snapshots/a.js', '/w/.exelyn/providers.json', '/w/web/.token']) {
    assert.equal(prefilter.evaluate({ type: 'file', path: file, title: 'deploy' }).pass, false, file);
  }
});

test('prefilter: deadline menaikkan urgensi', () => {
  const result = prefilter.evaluate({ type: 'notification', title: 'Tagihan jatuh tempo besok' });
  assert.equal(result.urgency, 'HIGH');
  assert.equal(result.zone, 'YELLOW');
});
