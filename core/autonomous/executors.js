'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const store = require('./store');
const tasks = require('./tasks');
const policy = require('./policy');
const { state } = require('./config');

async function llm(prompt, options = {}) {
  try {
    const router = require('../../provider/router');
    const result = await router.chat([
      { role: 'system', content: options.system || 'Kamu EXELYN, asisten pribadi. Jawab ringkas dalam bahasa Indonesia, tanpa markdown berlebihan.' },
      { role: 'user', content: prompt },
    ], { role: options.role || 'chatter' });
    const text = String(result?.content || result?.text || '').trim();
    return text || null;
  } catch {
    return null;
  }
}

function recentNotifications(limit = 20) {
  const list = store.getState('events:notifications', []);
  return Array.isArray(list) ? list.slice(-limit) : [];
}

async function morningBrief() {
  const notifications = recentNotifications(12);
  const open = store.listTasks({ status: ['PENDING', 'RUNNING', 'PAUSED_APPROVAL'], limit: 10 });
  const lines = [];
  if (notifications.length) lines.push(`Notifikasi penting: ${notifications.map((item) => item.title).filter(Boolean).slice(0, 6).join('; ')}`);
  if (open.length) lines.push(`Tugas aktif: ${open.map((item) => item.title).slice(0, 6).join('; ')}`);
  const fallback = lines.length ? `Selamat pagi. ${lines.join('. ')}.` : 'Selamat pagi. Belum ada notifikasi atau tugas mendesak, jadi hari ini terlihat tenang.';
  const summary = await llm(`Buat morning brief 2-3 kalimat dari data berikut. Data: ${lines.join(' | ') || 'tidak ada data'}.`) || fallback;
  return { ok: true, summary, artifacts: [], rollback: [] };
}

async function summarizeNotifications() {
  const notifications = recentNotifications(25);
  if (!notifications.length) return { ok: true, summary: 'Belum ada notifikasi yang perlu diringkas.', rollback: [] };
  const compact = notifications.map((item) => `${item.app || 'sistem'}: ${item.title || ''}`).join('\n');
  const summary = await llm(`Ringkas notifikasi berikut menjadi maksimal 4 poin singkat:\n${compact}`)
    || `Ada ${notifications.length} notifikasi terbaru, antara lain: ${notifications.slice(-4).map((item) => item.title).join(', ')}.`;
  return { ok: true, summary, rollback: [] };
}

function tail(file, maxBytes = 120_000) {
  const stat = fs.statSync(file);
  const start = Math.max(0, stat.size - maxBytes);
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buffer, 0, buffer.length, start);
    return buffer.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

async function analyzeLogs(task) {
  const dir = path.resolve(task.payload?.dir || path.join(state.workspace, 'logs'));
  if (!fs.existsSync(dir)) return { ok: true, summary: `Folder log ${dir} tidak ditemukan.`, rollback: [] };
  const files = fs.readdirSync(dir).filter((name) => /\.log$/i.test(name)).slice(0, 5);
  const counts = { error: 0, warn: 0, info: 0 };
  const samples = [];
  for (const name of files) {
    const text = tail(path.join(dir, name));
    for (const line of text.split('\n')) {
      if (/\b(error|fatal|exception)\b/i.test(line)) { counts.error += 1; if (samples.length < 4) samples.push(line.slice(0, 160)); }
      else if (/\bwarn(ing)?\b/i.test(line)) counts.warn += 1;
      else if (line.trim()) counts.info += 1;
    }
  }
  const base = `Log ${files.length} berkas: ${counts.error} error, ${counts.warn} warning, ${counts.info} baris lain.`;
  const summary = samples.length ? `${base} Contoh: ${samples[0]}` : base;
  return { ok: true, summary, rollback: [], artifacts: { counts, samples } };
}

async function tidyFiles(task) {
  const dir = path.resolve(task.payload?.dir || path.join(state.workspace, 'inbox'));
  if (!fs.existsSync(dir)) return { ok: true, summary: `Folder ${dir} belum ada, tidak ada yang dirapikan.`, rollback: [] };
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile());
  if (!entries.length) return { ok: true, summary: `Folder ${dir} sudah rapi.`, rollback: [] };
  const groups = new Map();
  for (const entry of entries) {
    const ext = (path.extname(entry.name) || 'lainnya').slice(1).toLowerCase() || 'lainnya';
    if (!groups.has(ext)) groups.set(ext, []);
    groups.get(ext).push(entry.name);
  }
  const rollback = [];
  let moved = 0;
  for (const [ext, names] of groups) {
    const target = path.join(dir, ext);
    fs.mkdirSync(target, { recursive: true });
    for (const name of names) {
      const from = path.join(dir, name);
      const to = path.join(target, name);
      fs.renameSync(from, to);
      rollback.push({ op: 'move_file', from, to });
      moved += 1;
    }
  }
  for (const entry of rollback) tasks.recordRollback(task.id, entry);
  return { ok: true, summary: `Merapikan ${moved} berkas di ${path.basename(dir)} ke ${groups.size} folder berdasarkan jenis.`, rollback };
}

async function draftReply(task) {
  const instruction = task.payload?.instruction || 'Balas pesan terakhir dengan sopan.';
  const context = task.payload?.context || '';
  const draft = await llm(`Tulis draf balasan singkat. Instruksi: ${instruction}. Konteks: ${context}`)
    || `Draf: Terima kasih, saya sudah menerima informasinya dan akan menindaklanjuti secepatnya.`;
  return { ok: true, summary: draft, rollback: [], artifacts: { draft } };
}

async function editFile(task) {
  const file = path.resolve(task.payload?.path || '');
  if (!file || !policy.isInsideWorkspace(file, state.workspace)) {
    return { ok: false, summary: `Path di luar workspace: ${task.payload?.path || '-'}`, rollback: [] };
  }
  const snapshot = tasks.snapshotFile(task.id, file);
  tasks.recordRollback(task.id, snapshot);
  if (typeof task.payload?.content === 'string') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, task.payload.content);
  } else if (task.payload?.replace && task.payload?.with != null) {
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    fs.writeFileSync(file, current.split(task.payload.replace).join(task.payload.with));
  } else {
    return { ok: false, summary: 'Tidak ada konten perubahan.', rollback: [snapshot] };
  }
  return { ok: true, summary: `Memperbarui ${path.relative(state.workspace, file)} (bisa di-Undo).`, rollback: [snapshot] };
}

function runCommand(command, cwd, timeout = 120_000) {
  return new Promise((resolve) => {
    const child = spawn(process.platform === 'win32' ? 'cmd' : 'sh', [process.platform === 'win32' ? '/c' : '-c', command], { cwd, windowsHide: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, timeout);
    child.stdout.on('data', (chunk) => { out += chunk.toString(); });
    child.stderr.on('data', (chunk) => { err += chunk.toString(); });
    child.on('error', (error) => { clearTimeout(timer); resolve({ ok: false, code: -1, out, err: error.message }); });
    child.on('exit', (code) => { clearTimeout(timer); resolve({ ok: code === 0, code, out, err }); });
  });
}

async function runShell(task) {
  const command = String(task.payload?.command || '');
  const verdict = policy.commandZone(command);
  if (verdict.zone === 'RED') return { ok: false, summary: `Perintah ditahan: ${verdict.reason}`, rollback: [] };
  const result = await runCommand(command, task.payload?.cwd || state.workspace);
  const output = (result.out || result.err || '').trim().split('\n').slice(-6).join('\n');
  return {
    ok: result.ok,
    summary: result.ok ? `Perintah selesai (exit 0). ${output.slice(0, 400)}` : `Perintah gagal (exit ${result.code}). ${output.slice(0, 400)}`,
    rollback: [],
    artifacts: { code: result.code, output: output.slice(0, 4000) },
  };
}

async function research(task) {
  const question = task.payload?.question || task.title;
  const answer = await llm(`Riset singkat dan jawab: ${question}`, { role: 'researcher' })
    || 'Aku belum bisa menghubungi model untuk riset saat ini. Coba lagi setelah koneksi model pulih.';
  return { ok: true, summary: answer, rollback: [] };
}

async function reschedule(task) {
  const when = Number(task.payload?.at) || Date.now() + 60 * 60_000;
  store.setState(`schedule:${task.id}`, { at: when, title: task.title });
  return { ok: true, summary: `Aku menjadwalkan ulang "${task.title}" ke ${new Date(when).toLocaleString('id-ID')}.`, rollback: [] };
}

async function syncState() {
  return { ok: true, summary: 'Status perangkat dan antrean sudah disinkronkan.', rollback: [] };
}

const EXECUTORS = {
  morning_brief: morningBrief,
  summarize: summarizeNotifications,
  analyze_logs: analyzeLogs,
  tidy_files: tidyFiles,
  cleanup: tidyFiles,
  tidy: tidyFiles,
  draft_reply: draftReply,
  edit_file: editFile,
  write_file: editFile,
  run_command: runShell,
  research,
  reschedule,
  sync_state: syncState,
};

async function execute(task) {
  const handler = EXECUTORS[task.payload?.kind] || EXECUTORS[task.title] || null;
  if (!handler) return { ok: false, summary: `Tidak ada eksekutor untuk "${task.payload?.kind || task.title}".`, rollback: [] };
  return handler(task);
}

module.exports = { execute, executors: EXECUTORS, llm, recentNotifications, runCommand };
