'use strict';

const fs = require('fs');
const path = require('path');

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

function info(file) {
  const absolute = path.resolve(String(file || ''));
  const stat = fs.statSync(absolute);
  const ext = path.extname(absolute).toLowerCase();
  return {
    path: absolute,
    name: path.basename(absolute),
    mime: MIME[ext] || 'application/octet-stream',
    size: stat.size,
    supported: Boolean(MIME[ext]),
  };
}

async function analyze(file, prompt = 'Jelaskan isi gambar ini secara detail. Jika ini screenshot UI, sebutkan elemen, error, dan saran perbaikan.') {
  const meta = info(file);
  if (!meta.supported) throw new Error(`Format gambar tidak didukung: ${meta.name}`);
  if (meta.size > 12 * 1024 * 1024) throw new Error(`Gambar terlalu besar (${meta.size} byte, maks 12MB).`);
  const data = fs.readFileSync(meta.path).toString('base64');
  const router = require('../provider/router');
  const response = await router.chat([
    {
      role: 'user',
      content: [
        { type: 'text', text: String(prompt || '') },
        { type: 'image_url', image_url: { url: `data:${meta.mime};base64,${data}` } },
      ],
    },
  ], { maxTokens: 1600, temperature: 0.2, role: 'vision' });
  return {
    ...meta,
    text: response?.content || response?.message?.content || '',
    model: response?.model || '',
    usage: response?.usage || null,
  };
}

function format(result) {
  return [
    `image: ${result.path}`,
    `mime: ${result.mime} · size: ${result.size} byte${result.model ? ` · model: ${result.model}` : ''}`,
    '',
    result.text || '(model tidak mengembalikan teks)',
  ].join('\n');
}

module.exports = { info, analyze, format, MIME };
