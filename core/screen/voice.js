'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const PROVIDERS = [
  { id: 'groq', env: 'GROQ_API_KEY', url: 'https://api.groq.com/openai/v1/audio/transcriptions', model: 'whisper-large-v3-turbo' },
  { id: 'openai', env: 'OPENAI_API_KEY', url: 'https://api.openai.com/v1/audio/transcriptions', model: 'whisper-1' },
];

function pick() {
  return PROVIDERS.find((provider) => process.env[provider.env]);
}

function available() {
  const provider = pick();
  return { available: Boolean(provider), provider: provider ? provider.id : null, model: provider ? provider.model : null };
}

async function transcribe(buffer, mime = 'audio/webm') {
  const provider = pick();
  if (!provider) throw new Error('STT belum dikonfigurasi. Isi GROQ_API_KEY atau OPENAI_API_KEY.');
  if (!buffer || !buffer.length) throw new Error('Audio kosong.');
  if (buffer.length > 20 * 1024 * 1024) throw new Error('Audio terlalu besar (maks 20MB).');
  const ext = /wav/i.test(mime) ? 'wav' : /mp4|m4a/i.test(mime) ? 'm4a' : /mpeg|mp3/i.test(mime) ? 'mp3' : 'webm';
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mime }), `speech.${ext}`);
  form.append('model', provider.model);
  form.append('response_format', 'json');
  const response = await fetch(provider.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env[provider.env]}` },
    body: form,
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`STT ${provider.id} gagal (${response.status}): ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  const text = String(data.text || '').trim();
  if (!text) throw new Error('STT tidak menghasilkan teks.');
  return { text, provider: provider.id, model: provider.model };
}

function speak(text, options = {}) {
  const value = String(text || '').trim().slice(0, 1200);
  if (!value) return Promise.reject(new Error('Teks kosong.'));
  const voice = options.voice || process.env.EXELYN_TTS_VOICE || 'en-US-AvaMultilingualNeural';
  const file = path.join(os.tmpdir(), `exelyn-voice-${crypto.randomBytes(6).toString('hex')}.mp3`);
  const python = options.python || process.env.PYTHON || 'python3';
  return new Promise((resolve, reject) => {
    execFile(python, ['-m', 'edge_tts', '--voice', voice, '--text', value, '--write-media', file], { timeout: 45000 }, (error) => {
      if (error) {
        fs.rmSync(file, { force: true });
        reject(new Error(`TTS tidak tersedia: ${error.message}`));
        return;
      }
      try {
        const buffer = fs.readFileSync(file);
        fs.rmSync(file, { force: true });
        resolve({ buffer, mime: 'audio/mpeg', voice });
      } catch (err) {
        reject(err);
      }
    });
  });
}

module.exports = { transcribe, speak, available };
