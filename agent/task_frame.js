'use strict';

const web = require('./web_quality');

const CODING = /\b(?:kode|code|implement|implementasi|fitur|feature|bug|error|refactor|test|tes|repo|project|proyek|file|fungsi|function|class|api|database|migrasi|migrate|build|compile|deploy)\b/i;
const RESEARCH = /\b(?:riset|research|cari|cari tahu|bandingkan|compare|analisis|analysis|sumber|source|berita|news|paper|jurnal)\b/i;
const SIMPLE = /^(?:halo|hai|hi|hello|hey|pagi|siang|sore|malam|apa kabar|terima kasih|thanks|makasih|ok|siap|siapa kamu|kamu siapa|bisa apa)\b/i;

const SURFACES = [
  { id: 'monitor', pattern: /\b(?:dashboard|monitor|observability|analytics|metrics|status page|admin panel|table|tabel)\b/i, label: 'Monitor', rule: 'densitas dan glanceability, bukan hero marketing' },
  { id: 'operate', pattern: /\b(?:console|admin|inbox|queue|workflow|operate|crud|manage|kelola)\b/i, label: 'Operate', rule: 'aksi dan selection state dominan' },
  { id: 'compare', pattern: /\b(?:pricing|harga|plan|compare|bandingkan|spec|fitur)\b/i, label: 'Compare', rule: 'kolom sejajar, satu pembeda utama' },
  { id: 'configure', pattern: /\b(?:settings|pengaturan|form|wizard|onboarding|profile|profil)\b/i, label: 'Configure', rule: 'progressive disclosure dan state simpan/validasi' },
  { id: 'explore', pattern: /\b(?:gallery|galeri|catalog|katalog|search|cari|filter|explore|jelajah)\b/i, label: 'Explore', rule: 'filter, grid hasil, dan peek/zoom' },
  { id: 'command', pattern: /\b(?:command|palette|inspector|editor|terminal|keyboard|shortcut)\b/i, label: 'Command / Inspect', rule: 'kecepatan dan fokus pada satu objek' },
  { id: 'decide', pattern: /\b(?:landing|marketing|company|portfolio|hero|promo|product page|halaman produk|website|company profile)\b/i, label: 'Decide / Learn', rule: 'satu ide per section; hero hanya untuk surface ini' },
];

function surfaceFor(input) {
  const text = String(input || '');
  return SURFACES.find((item) => item.pattern.test(text)) || { id: 'operate', label: 'Operate', rule: 'mulai dari pekerjaan utama user, bukan dekorasi' };
}

function complexityFor(input) {
  const text = String(input || '');
  const words = text.split(/\s+/).filter(Boolean).length;
  if (web.isWebBuildTask(text)) return words > 40 ? 'high' : 'medium';
  if (/\b(?:seluruh|semua|multi.file|arsitektur|migrasi|refactor|research|riset|bandingkan)\b/i.test(text)) return 'high';
  if (words <= 12 && !CODING.test(text)) return 'low';
  return 'medium';
}

function constraintsFor(input, ctx = {}) {
  const text = String(input || '');
  const out = [];
  if (web.isWebTask(text)) {
    out.push('Pertahankan stack dan komponen yang sudah ada; baca entry/token/komponen sebelum menulis.');
    out.push('Surface-first: tentukan satu archetype sebelum memilih warna/typography.');
    out.push('Responsive di 390, 768, dan 1440 px; tidak boleh overflow horizontal.');
    out.push('WCAG 2.2 AA: alt, label, nama tombol, focus-visible, kontras, reduced-motion.');
    out.push('Keamanan: tidak ada secret client, HTML mentah tanpa sanitasi, atau eval.');
    out.push('State nyata: loading, empty, error, disabled, fokus, dan mobile.');
    out.push('Anti-slop: tanpa gradient ungu/biru default, emoji sebagai ikon, placeholder, metrik palsu, atau card-in-card.');
  }
  if (/\b(?:jangan|tanpa|without|no)\b/i.test(text)) out.push('Patuhi larangan eksplisit user; jangan menambah fitur yang tidak diminta.');
  if (ctx.workingMemory?.goal) out.push(`Lanjutkan artefak: ${String(ctx.workingMemory.goal).slice(0, 220)}`);
  return out;
}

function acceptanceFor(input) {
  const text = String(input || '');
  if (web.isWebBuildTask(text)) {
    return [
      'Source lolos web_audit tanpa temuan high.',
      'Render diverifikasi di 390/768/1440 px tanpa overflow horizontal.',
      'Tidak ada console error, kontrol tanpa nama, input tanpa label, atau kontras teks di bawah 4.5:1.',
      'Security check: tidak ada secret client, HTML mentah tanpa sanitasi, atau eval.',
      'State loading/empty/error/disabled dan keyboard focus terlihat.',
      'Laporan akhir menyebut file yang diubah dan hasil verifikasi nyata.',
    ];
  }
  if (CODING.test(text)) {
    return [
      'Perubahan di file yang relevan dan tidak merusak perilaku lama.',
      'Verifikasi nyata dijalankan (test/syntax/build/script) dan hasilnya dilaporkan.',
    ];
  }
  if (RESEARCH.test(text)) {
    return [
      'Klaim faktual punya sumber yang benar-benar dibuka.',
      'Fakta, inferensi, dan ketidakpastian dipisahkan.',
    ];
  }
  return ['Jawaban langsung, ringkas, dan tidak mengarang hasil tool.'];
}

function analyze(input, ctx = {}) {
  const text = String(input || '').trim();
  const webTask = web.isWebTask(text);
  const build = web.isWebBuildTask(text);
  const surface = webTask ? surfaceFor(text) : null;
  const kind = webTask ? (build ? 'web-build' : 'web-question') : CODING.test(text) ? 'coding' : RESEARCH.test(text) ? 'research' : SIMPLE.test(text) ? 'chat' : 'general';
  const stack = webTask ? web.detectStack(ctx.workspace || process.cwd()) : null;
  return {
    kind,
    web: webTask,
    webBuild: build,
    surface,
    stack,
    complexity: complexityFor(text),
    constraints: constraintsFor(text, ctx),
    acceptance: acceptanceFor(text),
    question: web.isQuestionOnly(text),
  };
}

function render(frame) {
  if (!frame) return '';
  const lines = ['## TASK FRAME'];
  lines.push(`Jenis: ${frame.kind}${frame.complexity ? ` · kompleksitas ${frame.complexity}` : ''}`);
  if (frame.surface) lines.push(`Surface: ${frame.surface.label} — ${frame.surface.rule}`);
  if (frame.stack) lines.push(`Stack: ${frame.stack.frameworks.length ? frame.stack.frameworks.join(' · ') : 'belum terdeteksi'}`);
  if (frame.constraints?.length) {
    lines.push('Batasan:');
    for (const item of frame.constraints.slice(0, 10)) lines.push(`- ${item}`);
  }
  if (frame.acceptance?.length) {
    lines.push('Kriteria selesai:');
    for (const item of frame.acceptance.slice(0, 8)) lines.push(`- ${item}`);
  }
  lines.push('Aturan berpikir: tulis asumsi yang relevan, cek bukti tool sebelum menyimpulkan, dan jangan menimpa konteks lama dengan ringkasan tanpa bukti.');
  return lines.join('\n');
}

module.exports = { analyze, render, surfaceFor, complexityFor, acceptanceFor, constraintsFor };
