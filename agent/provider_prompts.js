'use strict';

function isNvidia(ctx = {}) {
  const configured = String(process.env.AI_PROVIDER || '').toLowerCase();
  const model = String(ctx.model || process.env.EXELYN_MODEL || process.env.NIM_MODEL || '').toLowerCase();
  return configured === 'nvidia' || model.includes('nemotron') || model.startsWith('nvidia/');
}

function nvidiaToolProtocol(ctx = {}) {
  if (!isNvidia(ctx)) return '';
  return [
    '# NVIDIA NIM / NEMOTRON TOOL PROTOCOL',
    'Gunakan native tool calls. Jangan menulis JSON action, markdown, atau penjelasan di dalam argumen tool.',
    'Setiap argumen WAJIB satu object JSON valid yang cocok dengan schema tool. Kirim semua field wajib; jangan mengosongkan field yang sudah diketahui.',
    'Jika tool mengembalikan error argumen, baca schema dengan tool_describe, perbaiki JSON, lalu panggil ulang tool yang sama satu kali.',
    'Untuk tugas independen, batch beberapa read-only tool dalam satu turn. Untuk write/command, hormati approval dan jangan mengulang aksi yang sama.',
    'Reasoning singkat boleh, tetapi hasil akhir harus berupa aksi tool atau jawaban final yang didukung output tool.',
  ].join('\n');
}

module.exports = { isNvidia, nvidiaToolProtocol };
