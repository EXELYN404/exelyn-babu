'use strict';

const fs = require('fs');
const path = require('path');
const store = require('../store');
const { state } = require('../config');
const ogg = require('./ogg');
const tts = require('./tts');
const spontaneity = require('./spontaneity');

async function createVoiceNote(text, options = {}) {
  const script = spontaneity.sanitizeScript(text, options.maxWords || 70);
  if (!script) throw new Error('naskah VN kosong');
  const audio = await tts.synthesize(script);
  const encoded = ogg.encodeWavToOgg(audio.buffer, { vendor: 'EXELYN' });
  const id = store.newId('vn');
  fs.mkdirSync(state.vnDir, { recursive: true });
  const file = path.join(state.vnDir, `${id}.ogg`);
  fs.writeFileSync(file, encoded.buffer);
  const record = {
    id,
    path: file,
    mime: 'audio/ogg',
    durationMs: encoded.durationMs,
    waveform: encoded.waveform,
    bytes: encoded.buffer.length,
    text: script,
    engine: audio.engine,
    createdAt: Date.now(),
  };
  store.saveVn(record);
  store.setState('vn:last', { id, at: record.createdAt });
  return record;
}

function lastVoiceNoteAt() {
  const value = store.getState('vn:last', null);
  return value && Number(value.at) ? Number(value.at) : 0;
}

async function maybeVoiceNote(text, options = {}) {
  const decision = spontaneity.decide({
    ...options,
    force: options.force || process.env.EXELYN_VN_FORCE === '1',
    lastVnAt: lastVoiceNoteAt(),
  });
  if (decision.mode !== 'VOICE_NOTE') return { mode: 'TEXT', decision, voiceNote: null };
  if (!(await tts.available())) return { mode: 'TEXT', decision: { ...decision, reason: 'TTS tidak tersedia' }, voiceNote: null };
  try {
    const voiceNote = await createVoiceNote(text, options);
    return { mode: 'VOICE_NOTE', decision, voiceNote };
  } catch (err) {
    return { mode: 'TEXT', decision: { ...decision, reason: `VN gagal: ${err.message}` }, voiceNote: null };
  }
}

function publicVoiceNote(record) {
  if (!record) return null;
  return {
    id: record.id,
    url: `/api/autonomous/vn/${record.id}`,
    durationMs: record.durationMs,
    waveform: record.waveform,
    mime: record.mime,
    text: record.text,
    bytes: record.bytes,
  };
}

module.exports = { createVoiceNote, maybeVoiceNote, lastVoiceNoteAt, publicVoiceNote };
