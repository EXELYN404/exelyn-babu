'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const LANG = process.env.EXELYN_TTS_LANG || 'id';

function run(command, args, timeout = 45_000) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(new Error(stderr || err.message), { code: err.code }));
      else resolve({ stdout, stderr });
    });
  });
}

function exists(file) {
  try { return fs.existsSync(file) && fs.statSync(file).size > 512; } catch { return false; }
}

function tmpFile(ext) {
  return path.join(os.tmpdir(), `exelyn-vn-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.${ext}`);
}

async function which(binary) {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const { stdout } = await run(cmd, [binary], 4000);
    return stdout.trim().split(/\r?\n/)[0] || '';
  } catch {
    return '';
  }
}

async function convertWithFfmpeg(input, output) {
  const ffmpeg = await which('ffmpeg');
  if (!ffmpeg) return false;
  await run(ffmpeg, ['-y', '-loglevel', 'error', '-i', input, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', output], 60_000);
  return exists(output);
}

const ENGINES = [
  {
    id: 'custom',
    async available() { return Boolean(process.env.EXELYN_TTS_CMD); },
    async speak(text) {
      const out = tmpFile('wav');
      const template = process.env.EXELYN_TTS_CMD;
      const command = template.replace(/\{out\}/g, out).replace(/\{text\}/g, JSON.stringify(text));
      await run(process.platform === 'win32' ? 'cmd' : 'sh', [process.platform === 'win32' ? '/c' : '-c', command], 60_000);
      if (!exists(out)) throw new Error('EXELYN_TTS_CMD tidak menghasilkan audio');
      return out;
    },
  },
  {
    id: 'edge-tts',
    async available() {
      const python = process.env.PYTHON || 'python3';
      if (!(await which(python))) return false;
      try {
        await run(python, ['-c', 'import edge_tts'], 8000);
        return true;
      } catch {
        return false;
      }
    },
    async speak(text) {
      const mp3 = tmpFile('mp3');
      const wav = tmpFile('wav');
      await run(process.env.PYTHON || 'python3', ['-m', 'edge_tts', '--voice', process.env.EXELYN_TTS_VOICE || 'id-ID-GadisNeural', '--text', text, '--write-media', mp3], 60_000);
      if (!exists(mp3)) throw new Error('edge-tts gagal');
      if (!(await convertWithFfmpeg(mp3, wav))) {
        fs.unlinkSync(mp3);
        throw new Error('edge-tts butuh ffmpeg untuk konversi WAV');
      }
      fs.unlinkSync(mp3);
      return wav;
    },
  },
  {
    id: 'espeak-ng',
    async available() { return Boolean(await which('espeak-ng')); },
    async speak(text) {
      const out = tmpFile('wav');
      await run('espeak-ng', ['-v', LANG, '-s', '165', '-w', out, text], 60_000);
      if (!exists(out)) throw new Error('espeak-ng gagal');
      return out;
    },
  },
  {
    id: 'espeak',
    async available() { return Boolean(await which('espeak')); },
    async speak(text) {
      const out = tmpFile('wav');
      await run('espeak', ['-v', LANG, '-s', '165', '-w', out, text], 60_000);
      if (!exists(out)) throw new Error('espeak gagal');
      return out;
    },
  },
  {
    id: 'pico2wave',
    async available() { return Boolean(await which('pico2wave')); },
    async speak(text) {
      const out = tmpFile('wav');
      await run('pico2wave', ['-l', process.env.EXELYN_TTS_PICO_LANG || 'en-US', '-w', out, text], 60_000);
      if (!exists(out)) throw new Error('pico2wave gagal');
      return out;
    },
  },
  {
    id: 'macos-say',
    async available() { return process.platform === 'darwin' && Boolean(await which('say')); },
    async speak(text) {
      const aiff = tmpFile('aiff');
      const out = tmpFile('wav');
      await run('say', ['-v', process.env.EXELYN_TTS_MAC_VOICE || 'Damayanti', '-o', aiff, text], 60_000);
      if (!exists(aiff)) throw new Error('say gagal');
      const afconvert = await which('afconvert');
      if (afconvert) await run(afconvert, ['-f', 'WAVE', '-d', 'LEI16@48000', aiff, out], 60_000);
      fs.unlinkSync(aiff);
      if (!exists(out)) throw new Error('afconvert gagal');
      return out;
    },
  },
  {
    id: 'windows-sapi',
    async available() { return process.platform === 'win32'; },
    async speak(text) {
      const out = tmpFile('wav');
      const script = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${out.replace(/'/g, "''")}'); $s.Speak([Console]::In.ReadToEnd()); $s.Dispose()`;
      await new Promise((resolve, reject) => {
        const child = execFile('powershell', ['-NoProfile', '-Command', script], { timeout: 60_000, windowsHide: true }, (err) => (err ? reject(err) : resolve()));
        child.stdin.end(text);
      });
      if (!exists(out)) throw new Error('SAPI gagal');
      return out;
    },
  },
];

let cached = null;

async function resolveEngine() {
  if (cached) return cached;
  for (const engine of ENGINES) {
    try {
      if (await engine.available()) {
        cached = engine;
        return engine;
      }
    } catch {}
  }
  return null;
}

async function synthesize(text) {
  const spoken = String(text || '').trim();
  const errors = [];
  for (const engine of ENGINES) {
    try {
      if (!(await engine.available())) continue;
      const file = await engine.speak(spoken);
      const buffer = fs.readFileSync(file);
      try { fs.unlinkSync(file); } catch {}
      cached = engine;
      return { buffer, engine: engine.id };
    } catch (err) {
      errors.push(`${engine.id}: ${err.message}`);
    }
  }
  const error = new Error(`TTS tidak tersedia di perangkat ini${errors.length ? ` (${errors.join('; ').slice(0, 200)})` : ''}`);
  error.code = 'TTS_UNAVAILABLE';
  throw error;
}

async function available() {
  return Boolean(await resolveEngine());
}

module.exports = { synthesize, available, resolveEngine, engines: ENGINES };
