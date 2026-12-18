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
  const customUrl = String(process.env.EXELYN_STT_URL || '').trim();
  if (customUrl) {
    return {
      id: 'custom',
      url: customUrl,
      model: String(process.env.EXELYN_STT_MODEL || 'whisper-1').trim(),
      key: String(process.env.EXELYN_STT_API_KEY || '').trim(),
    };
  }
  const provider = PROVIDERS.find((item) => process.env[item.env]);
  return provider ? { ...provider, key: process.env[provider.env] } : null;
}

function available() {
  const provider = pick();
  return { available: Boolean(provider), provider: provider ? provider.id : null, model: provider ? provider.model : null };
}

async function transcribe(buffer, mime = 'audio/webm', options = {}) {
  const provider = pick();
  if (!provider) throw new Error('STT is not configured. Set GROQ_API_KEY, OPENAI_API_KEY, or EXELYN_STT_URL.');
  if (!buffer || !buffer.length) throw new Error('Audio is empty.');
  if (buffer.length > 20 * 1024 * 1024) throw new Error('Audio is larger than 20 MB.');
  const ext = /wav/i.test(mime) ? 'wav' : /mp4|m4a/i.test(mime) ? 'm4a' : /mpeg|mp3/i.test(mime) ? 'mp3' : /ogg|opus/i.test(mime) ? 'ogg' : 'webm';
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mime }), `speech.${ext}`);
  form.append('model', provider.model);
  form.append('response_format', 'json');
  const language = String(options.language || '').trim();
  if (language) form.append('language', language);
  const headers = provider.key ? { Authorization: `Bearer ${provider.key}` } : {};
  const response = await fetch(provider.url, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`STT ${provider.id} failed (${response.status}): ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  const text = String(data.text || '').trim();
  if (!text) throw new Error('STT returned no text.');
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
