'use strict';

const store = require('./store');
const reports = require('./reports');
const policy = require('./policy');
const telegram = require('./telegram');
const model = require('./model');
const termux = require('./termux');
const incidents = require('./incidents');
const routines = require('./routines');
const watchdog = require('./watchdog');
const supervisor = require('./supervisor');
const janitor = require('./janitor');

const FEATURES = ['watchdog', 'supervisor', 'janitor', 'routines', 'incidents'];
const timers = new Map();
let started = false;
let startedAt = null;
let lastFeature = '';

function config() {
  return store.getConfig();
}

function enabled() {
  if (process.env.EXELYN_AUTONOMY === '0') return false;
  return config().enabled !== false;
}

async function publish(report) {
  const cfg = config();
  let finalReport = report;
  if (cfg.model?.enabled && report.status === 'failed') {
    try {
      const summary = await model.summarizeReport(report);
      if (summary.ok) finalReport = { ...report, summary: summary.text, model: summary.model };
    } catch {}
  }
  store.addReport(finalReport);
  incidents.record(finalReport);
  reports.emit(finalReport);
  if (cfg.report?.telegram !== false && cfg.telegram?.enabled !== false) {
    telegram.sendReport(finalReport, { config: cfg }).catch(() => {});
  }
  return finalReport;
}

async function runFeature(name, options = {}) {
  const feature = String(name || '').toLowerCase();
  if (!FEATURES.includes(feature)) {
    return reports.make({ feature: feature || 'autonomy', status: 'failed', summary: `Fitur autonomy tidak dikenal: ${feature}` });
  }
  const cfg = config();
  const gate = policy.evaluate({ config: cfg, termuxStatus: options.termuxStatus, now: options.now });
  if (!gate.ok && !options.ignorePolicy) {
    const report = reports.make({
      feature,
      status: 'blocked',
      summary: `Diblokir policy: ${gate.reasons.join(' · ')}`,
      detail: JSON.stringify(gate.termux),
    });
    if (options.publishBlocked) await publish(report);
    return report;
  }
  const lock = store.acquireLock(feature);
  if (!lock.ok) {
    return reports.make({ feature, status: 'blocked', summary: lock.reason });
  }
  const job = store.addJob({ feature, status: 'running', trigger: options.trigger || 'manual' });
  const startedAtMs = Date.now();
  lastFeature = feature;
  try {
    let report;
    if (feature === 'watchdog') report = await watchdog.runWatchdog(options);
    else if (feature === 'supervisor') report = await supervisor.runSupervisor(options);
    else if (feature === 'janitor') report = await janitor.runJanitor(options);
    else if (feature === 'routines') {
      const due = routines.due(Date.now());
      if (!due.length) {
        report = reports.make({ feature: 'routines', status: 'skipped', summary: 'Tidak ada routine yang jatuh tempo.' });
      } else {
        const results = [];
        for (const routine of due) {
          const result = await routines.runRoutine(routine.name, { ...options, routine });
          results.push(result);
          routines.markRun(routine);
        }
        const failed = results.filter((item) => item.status === 'failed');
        report = reports.make({
          feature: 'routines',
          status: failed.length ? 'failed' : 'success',
          summary: `${results.length} routine dijalankan${failed.length ? `, ${failed.length} gagal` : ''}.`,
          detail: results.map((item) => reports.render(item, { max: 1200 })).join('\n\n'),
          error: failed.map((item) => item.error).filter(Boolean).join('\n').slice(0, 2000),
          durationMs: Date.now() - startedAtMs,
          risk: 'medium',
        });
      }
    } else {
      const mined = incidents.mineSkills({ minOccurrences: cfg.incidents?.minOccurrences });
      report = reports.make({
        feature: 'incidents',
        status: 'success',
        summary: `Incident: ${mined.incidents}; skill baru: ${mined.created.length}.`,
        detail: mined.created.map((item) => `${item.name} (${item.count}x)`).join('\n'),
        actions: mined.created.map((item) => `skill ${item.name}`),
        durationMs: Date.now() - startedAtMs,
      });
    }
    report.jobId = job.id;
    if (report.status === 'skipped' && options.trigger === 'scheduler') {
      store.updateJob(job.id, { status: 'skipped', durationMs: Date.now() - startedAtMs, reportId: report.id });
      return report;
    }
    const published = await publish(report);
    store.updateJob(job.id, { status: published.status, durationMs: Date.now() - startedAtMs, reportId: published.id });
    store.setState({ lastRunAt: new Date().toISOString(), lastFeature: feature });
    return published;
  } catch (err) {
    const report = reports.make({
      feature,
      status: 'failed',
      summary: `Autonomy error: ${err.message}`,
      error: err.stack || err.message,
      jobId: job.id,
      durationMs: Date.now() - startedAtMs,
    });
    const published = await publish(report);
    store.updateJob(job.id, { status: 'failed', durationMs: Date.now() - startedAtMs, reportId: published.id, error: err.message });
    return published;
  } finally {
    store.releaseLock();
  }
}

function start() {
  if (started) return { ok: true, already: true, startedAt };
  if (!enabled()) return { ok: false, reason: 'autonomy dimatikan (EXELYN_AUTONOMY=0)' };
  const cfg = config();
  started = true;
  startedAt = new Date().toISOString();
  const schedule = [
    ['watchdog', cfg.watchdog],
    ['supervisor', cfg.supervisor],
    ['janitor', cfg.janitor],
    ['routines', cfg.routines],
    ['incidents', cfg.incidents],
  ];
  for (const [name, section] of schedule) {
    if (!section || section.enabled === false) continue;
    const interval = Math.max(30000, Number(section.intervalMs) || 300000);
    const timer = setInterval(() => {
      runFeature(name, { trigger: 'scheduler' }).catch(() => {});
    }, interval);
    timer.unref?.();
    timers.set(name, timer);
  }
  store.setState({ schedulerStartedAt: startedAt });
  const boot = reports.make({
    feature: 'autonomy',
    status: 'success',
    summary: 'Autonomy aktif: watchdog, supervisor, janitor, routines, incidents.',
    detail: 'Report job otomatis tampil di chat TUI dan dikirim ke Telegram jika bot sudah terhubung. Termux policy selalu aktif; model lokal dipakai otomatis jika GGUF/endpoint tersedia.',
    actions: [
      ...Array.from(timers.keys()).map((name) => `jadwal ${name}`),
      'termux policy',
      'model lokal otomatis',
      'telegram otomatis',
    ],
    risk: 'low',
  });
  setTimeout(() => { publish(boot).catch(() => {}); }, 0);
  return { ok: true, startedAt, features: Array.from(timers.keys()) };
}

function stop() {
  for (const timer of timers.values()) clearInterval(timer);
  timers.clear();
  started = false;
  store.setState({ schedulerStoppedAt: new Date().toISOString() });
  return { ok: true };
}

async function status(options = {}) {
  const cfg = config();
  const tg = await telegram.detect({ config: cfg, validate: Boolean(options.validateTelegram) });
  const local = model.detect();
  const tx = termux.status();
  return {
    enabled: enabled(),
    started,
    startedAt,
    features: Array.from(timers.keys()),
    lastFeature,
    config: cfg,
    telegram: tg,
    model: local,
    termux: tx,
    jobs: store.listJobs(8),
    reports: store.listReports(8),
    incidents: incidents.list(8),
    state: store.state(),
  };
}

function formatStatus(statusValue) {
  const s = statusValue;
  const lines = [
    `Autonomy : ${s.started ? 'AKTIF' : s.enabled ? 'SIAP' : 'OFF'}`,
    `Fitur    : ${s.features.length ? s.features.join(', ') : '(belum dijadwalkan)'}`,
    `Terakhir : ${s.state.lastFeature || '-'} · ${s.state.lastRunAt || '-'}`,
    '',
    `Telegram : ${s.telegram.configured ? 'siap' : 'belum siap'}${s.telegram.botUsername ? ` (@${s.telegram.botUsername})` : ''}${s.telegram.running ? ' · gateway jalan' : ''}`,
    `  ${s.telegram.reason || (s.telegram.chatIds.length ? `chat ${s.telegram.chatIds.join(', ')}` : 'chat belum terdeteksi')}`,
    `Model    : ${s.model.available ? `${s.model.modelName || s.model.url} (${s.model.mode})` : 'tidak aktif'} · ${s.model.reason || 'siap'}`,
    `Termux   : ${s.termux.termux ? `baterai ${s.termux.battery?.percentage ?? '?'}% · ${s.termux.battery?.charging ? 'charging' : 'battery'}` : 'bukan Termux'}`,
    '',
    `Job      : ${s.jobs.length} terakhir`,
    ...s.jobs.slice(0, 5).map((job) => `- ${job.id} ${job.feature} ${job.status} ${job.durationMs || 0}ms`),
    `Incident : ${s.incidents.length} terakhir`,
    ...s.incidents.slice(0, 3).map((item) => `- ${item.feature} ${item.count}x ${item.summary || ''}`.slice(0, 160)),
  ];
  return lines.join('\n');
}

async function command(args = '') {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
  const action = (parts.shift() || 'status').toLowerCase();
  if (action === 'status') {
    const value = await status({ validateTelegram: false });
    return { ok: true, title: 'Autonomy', body: formatStatus(value), value };
  }
  if (action === 'start') {
    store.updateConfig({ enabled: true });
    const result = start();
    return { ok: result.ok, title: 'Autonomy', body: result.ok ? `Autonomy aktif.\n${formatStatus(await status())}` : result.reason, value: result };
  }
  if (action === 'stop') {
    store.updateConfig({ enabled: false });
    stop();
    return { ok: true, title: 'Autonomy', body: 'Autonomy dihentikan. Konfigurasi disimpan sebagai enabled=false.' };
  }
  if (action === 'run') {
    const feature = parts[0];
    if (!feature) return { ok: false, title: 'Autonomy', body: 'Pakai: /autonomy run watchdog|supervisor|janitor|routines|incidents' };
    const report = await runFeature(feature, { trigger: 'tui', publishBlocked: true, ignorePolicy: false });
    return { ok: report.status !== 'failed', title: `Autonomy · ${feature}`, body: reports.render(report), value: report };
  }
  if (action === 'jobs') {
    const jobs = store.listJobs(30);
    return {
      ok: true,
      title: 'Autonomy jobs',
      body: jobs.length ? jobs.map((job) => `${job.id} · ${job.feature} · ${job.status} · ${job.durationMs || 0}ms`).join('\n') : 'Belum ada job.',
      value: jobs,
    };
  }
  if (action === 'report') {
    const report = store.listReports(1)[0];
    return { ok: Boolean(report), title: 'Autonomy report', body: report ? reports.render(report) : 'Belum ada report.', value: report };
  }
  if (action === 'telegram') {
    if (parts[0] === 'test') {
      const result = await telegram.sendTest(config());
      return { ok: result.ok, title: 'Telegram', body: result.ok ? 'Test report terkirim.' : result.error || 'Gagal mengirim.', value: result };
    }
    const info = await telegram.detect({ config: config(), validate: true });
    return { ok: info.configured, title: 'Telegram', body: formatStatus({ ...(await status({ validateTelegram: false })), telegram: info }), value: info };
  }
  if (action === 'model') {
    const sub = parts[0] || 'status';
    if (sub === 'enable') store.updateConfig({ model: { enabled: true } });
    if (sub === 'disable') store.updateConfig({ model: { enabled: false } });
    if (sub === 'path') store.updateConfig({ model: { modelPath: parts.slice(1).join(' '), enabled: true } });
    if (sub === 'url') store.updateConfig({ model: { url: parts.slice(1).join(' '), enabled: true } });
    const info = model.detect();
    return {
      ok: info.available,
      title: 'Local model',
      body: [
        `Status  : ${info.available ? 'tersedia' : 'tidak aktif'}`,
        `Mode    : ${info.mode}`,
        `Model   : ${info.modelName || info.model || '-'}`,
        `Runtime : ${info.binary}`,
        `Context : ${info.context} · threads ${info.threads} · max ${info.maxTokens}`,
        info.reason || '',
        '',
        'Set path: /autonomy model path /path/model.gguf',
        'Set URL : /autonomy model url http://127.0.0.1:8080/completion',
      ].filter(Boolean).join('\n'),
      value: info,
    };
  }
  if (action === 'termux') {
    const value = termux.status();
    return {
      ok: true,
      title: 'Termux policy',
      body: `Termux: ${value.termux ? 'ya' : 'tidak'}\nBaterai: ${value.battery ? `${value.battery.percentage}% (${value.battery.charging ? 'charging' : 'battery'})` : 'tidak tersedia'}\nJaringan: ${value.network ? `${value.network.connected ? 'terhubung' : 'offline'}${value.network.metered ? ' · metered' : ''}` : 'tidak tersedia'}`,
      value,
    };
  }
  if (action === 'incidents') {
    if (parts[0] === 'mine') {
      const result = incidents.mineSkills({ minOccurrences: config().incidents?.minOccurrences });
      return { ok: true, title: 'Incident miner', body: `Incident: ${result.incidents}\nSkill dibuat: ${result.created.length}\n${result.created.map((item) => `- ${item.name} (${item.count}x)`).join('\n')}`, value: result };
    }
    const items = incidents.list(30);
    return { ok: true, title: 'Incidents', body: items.length ? items.map((item) => `${item.feature} · ${item.count}x · ${item.summary || ''}`).join('\n') : 'Belum ada incident.', value: items };
  }
  if (action === 'routine') {
    if (parts[0] === 'run') {
      const name = parts.slice(1).join(' ');
      const report = await routines.runRoutine(name);
      await publish(report);
      return { ok: report.status !== 'failed', title: `Routine ${name}`, body: reports.render(report), value: report };
    }
    const items = routines.list();
    return { ok: true, title: 'Routines', body: items.length ? items.map((item) => `${item.name} · ${item.steps.length} langkah · ${item.intervalMs || 'default'}ms`).join('\n') : 'Belum ada routine. Tambahkan di memory/autonomy/routines.json.', value: items };
  }
  if (action === 'config') {
    return { ok: true, title: 'Autonomy config', body: JSON.stringify(config(), null, 2), value: config() };
  }
  return { ok: false, title: 'Autonomy', body: 'Aksi: status, start, stop, run <fitur>, jobs, report, telegram [test], model, termux, incidents [mine], routine [run <nama>], config' };
}

module.exports = {
  FEATURES,
  config,
  enabled,
  start,
  stop,
  status,
  command,
  runFeature,
  publish,
  formatStatus,
  reports,
  onReport: reports.onReport,
  emit: reports.emit,
  store,
};
