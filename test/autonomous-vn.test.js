'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.AI_PROVIDER = '__none__';
const ogg = require('../core/autonomous/vn/ogg');
const spontaneity = require('../core/autonomous/vn/spontaneity');

function wavFrom(samples, rate = 24000) {
  const pcm = ogg.toInt16(samples);
  const wav = Buffer.alloc(44 + pcm.length);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + pcm.length, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(pcm.length, 40);
  pcm.copy(wav, 44);
  return wav;
}

test('vn: WAV 24kHz dikonversi menjadi Ogg Opus mono yang valid', () => {
  const rate = 24000;
  const samples = new Float32Array(rate);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin((2 * Math.PI * 220 * i) / rate) * 0.4;
  const encoded = ogg.encodeWavToOgg(wavFrom(samples, rate));
  assert.equal(encoded.buffer.subarray(0, 4).toString('ascii'), 'OggS');
  assert.ok(encoded.buffer.includes(Buffer.from('OpusHead')));
  assert.ok(encoded.buffer.includes(Buffer.from('OpusTags')));
  assert.ok(encoded.durationMs >= 900 && encoded.durationMs <= 1100);
  assert.equal(encoded.waveform.length, 48);
  assert.ok(encoded.waveform.every((value) => value >= 0 && value <= 1));
});

test('vn: waveform mengikuti amplitudo audio', () => {
  const quiet = new Float32Array(48000).fill(0.01);
  const loud = new Float32Array(48000).fill(0.8);
  const a = ogg.waveform(quiet, 16);
  const b = ogg.waveform(loud, 16);
  assert.ok(Math.max(...b) >= Math.max(...a));
  assert.ok(a.every((value) => value >= 0.04));
});

test('vn: spontaneity menghormati DND, jam tenang, cooldown, dan zona merah', () => {
  const base = { context: { title: 'Halo' }, awareness: { allowVoice: true }, random: 0.01, urgency: 'LOW', zone: 'GREEN' };
  assert.equal(spontaneity.decide(base).mode, 'VOICE_NOTE');
  assert.equal(spontaneity.decide({ ...base, awareness: { allowVoice: false } }).mode, 'TEXT');
  assert.equal(spontaneity.decide({ ...base, quiet: true }).mode, 'TEXT');
  assert.equal(spontaneity.decide({ ...base, zone: 'RED' }).mode, 'TEXT');
  assert.equal(spontaneity.decide({ ...base, urgency: 'HIGH' }).mode, 'TEXT');
  assert.equal(spontaneity.decide({ ...base, lastVnAt: Date.now() - 1000 }).mode, 'TEXT');
  assert.equal(spontaneity.decide({ ...base, llmMode: 'TEXT' }).mode, 'TEXT');
});

test('vn: naskah dibersihkan dari markdown, URL, dan emoji', () => {
  const clean = spontaneity.sanitizeScript('Halo **kamu**! Lihat https://x.test 😀 `kode` [tautan](https://y.test)');
  assert.equal(clean.includes('http'), false);
  assert.equal(clean.includes('*'), false);
  assert.equal(clean.includes('😀'), false);
  assert.ok(clean.length > 0);
});
