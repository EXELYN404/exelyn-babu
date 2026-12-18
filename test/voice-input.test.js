'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const voiceInput = require('../gateway/voice_input');
const voice = require('../core/screen/voice');
const tools = require('../agent/modern_tools');

const AUDIO = Buffer.from('fake-ogg-audio-bytes');
const STT_ENV = ['EXELYN_STT_URL', 'EXELYN_STT_MODEL', 'EXELYN_STT_API_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY'];

function withEnv(values) {
  const saved = {};
  for (const key of STT_ENV) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  Object.assign(process.env, values);
  return () => {
    for (const key of STT_ENV) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  };
}

function startServer() {
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/file') {
      res.writeHead(200, { 'Content-Type': 'audio/ogg' });
      res.end(AUDIO);
      return;
    }
    if (req.method === 'POST' && req.url === '/transcribe') {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (!body.includes('name="file"') || !body.includes('fake-ogg-audio-bytes')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'missing audio part' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ text: 'halo dunia' }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function fakeCtx(port) {
  return {
    telegram: {
      getFileLink: async () => new URL(`http://127.0.0.1:${port}/file`),
    },
  };
}

test('custom STT endpoint reports as the active provider', () => {
  const restore = withEnv({ EXELYN_STT_URL: 'http://127.0.0.1:9/transcribe', EXELYN_STT_MODEL: 'whisper-large-v3' });
  try {
    assert.deepEqual(voice.available(), { available: true, provider: 'custom', model: 'whisper-large-v3' });
  } finally {
    restore();
  }
});

test('Telegram voice notes download and transcribe through the STT endpoint', async () => {
  const server = await startServer();
  const { port } = server.address();
  const restore = withEnv({ EXELYN_STT_URL: `http://127.0.0.1:${port}/transcribe` });
  try {
    const result = await voiceInput.transcribeMedia(fakeCtx(port), {
      file_id: 'voice-1',
      mime_type: 'audio/ogg',
      file_size: AUDIO.length,
    });
    assert.equal(result.text, 'halo dunia');
    assert.equal(result.provider, 'custom');
  } finally {
    restore();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('voice notes over 20 MB are rejected before any network call', async () => {
  let called = false;
  const ctx = { telegram: { getFileLink: async () => { called = true; return 'http://127.0.0.1:9/file'; } } };
  await assert.rejects(
    voiceInput.transcribeMedia(ctx, { file_id: 'big', file_size: voiceInput.MAX_BYTES + 1 }),
    /larger than 20 MB/,
  );
  assert.equal(called, false);
});

test('messages without audio are rejected with a clear error', async () => {
  await assert.rejects(voiceInput.transcribeMedia({ telegram: {} }, null), /no audio attachment/);
  assert.equal(voiceInput.mediaOf({ photo: [{}] }), null);
  assert.equal(voiceInput.mimeOf({}), 'audio/ogg');
});

test('transcribe_audio tool reports status and transcribes a local file', async () => {
  const server = await startServer();
  const { port } = server.address();
  const restore = withEnv({ EXELYN_STT_URL: `http://127.0.0.1:${port}/transcribe` });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-voice-tool-'));
  try {
    const status = JSON.parse(await tools.execute('transcribe_audio', { action: 'status' }, { workspace: dir }));
    assert.equal(status.provider, 'custom');
    fs.writeFileSync(path.join(dir, 'memo.ogg'), AUDIO);
    const result = JSON.parse(await tools.execute('transcribe_audio', { path: 'memo.ogg', language: 'id' }, { workspace: dir }));
    assert.equal(result.text, 'halo dunia');
    assert.equal(result.file, 'memo.ogg');
    assert.equal(result.bytes, AUDIO.length);
  } finally {
    restore();
    fs.rmSync(dir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
});

test('transcribe_audio requires a path unless action is status', async () => {
  await assert.rejects(tools.execute('transcribe_audio', {}, { workspace: process.cwd() }), /path is required/);
});
