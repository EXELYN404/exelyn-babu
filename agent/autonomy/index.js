'use strict';

const path = require('path');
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
let defaultWorkspace = null;

function config() {
  return store.getConfig();
}

function enabled() {
  if (process.env.EXELYN_AUTONOMY === '0') return false;
  return config().enabled !== false;
}

async function publish(report) {
  if (!reports.shouldNotify(report)) return report;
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
    return reports.make({ feature: feature || 'autonomy', status: 'failed', summary: `Fitur autonomy unknown: ${feature}` });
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
        report = reports.make({ feature: 'routines', status: 'skipped', summary: 'No routine that jatuh tempo.' });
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
          summary: `${results.length} routines ran${failed.length ? `, ${failed.length} failed` : ''}.`,
          detail: results.map((item) => reports.render(item, { max: 1200 })).join('\n\n'),
          error: failed.map((item) => item.error).filter(Boolean).join('\n').slice(0, 2000),
          durationMs: Date.now() - startedAtMs,
          risk: 'medium',
          notify: true,
        });
      }
    } else {
      const mined = incidents.mineSkills({ minOccurrences: cfg.incidents?.minOccurrences });
      report = reports.make({
        feature: 'incidents',
        status: 'success',
        summary: `Incident: ${mined.incidents}; skill new: ${mined.created.length}.`,
        detail: mined.created.map((item) => `${item.name} (${item.count}x)`).join('\n'),
        actions: mined.created.map((item) => `skill ${item.name}`),
        durationMs: Date.now() - startedAtMs,
        notify: mined.created.length > 0,
      });
    }
    report.jobId = job.id;
    if (!reports.shouldNotify(report)) {
      store.updateJob(job.id, { status: 'quiet', durationMs: Date.now() - startedAtMs });
      store.setState({ lastRunAt: new Date().toISOString(), lastFeature: feature, lastQuietAt: new Date().toISOString() });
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

function start(options = {}) {
  if (options.workspace) defaultWorkspace = path.resolve(options.workspace);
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
      runFeature(name, { trigger: 'scheduler', cwd: defaultWorkspace || undefined }).catch(() => {});
    }, interval);
    timer.unref?.();
    timers.set(name, timer);
  }
  store.setState({ schedulerStartedAt: startedAt });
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
  let engine = null;
  try { engine = require('./engine').status(); } catch {}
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
    engine,
  };
}

function formatStatus(statusValue) {
  const s = statusValue;
  const lines = [
    `Autonomy : ${s.started ? 'ACTIVE' : s.enabled ? 'READY' : 'OFF'}`,
    `Features : ${s.features.length ? s.features.join(', ') : '(not scheduled)'}`,
    `Last     : ${s.state.lastFeature || '-'} · ${s.state.lastRunAt || '-'}`,
    '',
    `Telegram : ${s.telegram.configured ? 'ready' : 'not ready'}${s.telegram.botUsername ? ` (@${s.telegram.botUsername})` : ''}${s.telegram.running ? ' · gateway running' : ''}`,
    `  ${s.telegram.reason || (s.telegram.chatIds.length ? `chat ${s.telegram.chatIds.join(', ')}` : 'chat not detected')}`,
    `Model    : ${s.model.available ? `${s.model.modelName || s.model.url} (${s.model.mode})` : 'inactive'} · ${s.model.reason || 'ready'}`,
    `Termux   : ${s.termux.termux ? `battery ${s.termux.battery?.percentage ?? '?'}% · ${s.termux.battery?.charging ? 'charging' : 'battery'}` : 'not Termux'}`,
    '',
    `Engine   : ${s.engine?.started ? 'ACTIVE' : 'ready'} · jobs ${s.engine?.jobs?.total || 0} · kanban ${s.engine?.kanban?.total || 0}`,
    `jobs     : ${s.jobs.length} latest`,
    ...s.jobs.slice(0, 5).map((job) => `- ${job.id} ${job.feature} ${job.status} ${job.durationMs || 0}ms`),
    `Incident : ${s.incidents.length} latest`,
    ...s.incidents.slice(0, 3).map((item) => `- ${item.feature} ${item.count}x ${item.summary || ''}`.slice(0, 160)),
  ];
  return lines.join('\n');
}

async function command(args = '', options = {}) {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
  const action = (parts.shift() || 'status').toLowerCase();
  if (action === 'status') {
    const value = await status({ validateTelegram: false });
    return { ok: true, title: 'Autonomy', body: formatStatus(value), value };
  }
  if (action === 'start') {
    store.updateConfig({ enabled: true });
    const result = start();
    return { ok: result.ok, title: 'Autonomy', body: result.ok ? `Autonomy active.\n${formatStatus(await status())}` : result.reason, value: result };
  }
  if (action === 'stop') {
    store.updateConfig({ enabled: false });
    stop();
    return { ok: true, title: 'Autonomy', body: 'Autonomy stopped. Configuration saved with enabled=false.' };
  }
  if (action === 'run') {
    const feature = parts[0];
    if (!feature) return { ok: false, title: 'Autonomy', body: 'Use: /autonomy run watchdog|supervisor|janitor|routines|incidents' };
    const report = await runFeature(feature, {
      ...options,
      cwd: options.cwd || options.workspace,
      trigger: 'tui',
      publishBlocked: true,
      ignorePolicy: false,
    });
    return { ok: report.status !== 'failed', title: `Autonomy · ${feature}`, body: reports.render(report), value: report };
  }
  if (action === 'jobs') {
    const jobs = store.listJobs(30);
    return {
      ok: true,
      title: 'Autonomy jobs',
      body: jobs.length ? jobs.map((job) => `${job.id} · ${job.feature} · ${job.status} · ${job.durationMs || 0}ms`).join('\n') : 'No job.',
      value: jobs,
    };
  }
  if (action === 'report') {
    const report = store.listReports(1)[0];
    return { ok: Boolean(report), title: 'Autonomy report', body: report ? reports.render(report) : 'No report.', value: report };
  }
  if (action === 'telegram') {
    if (parts[0] === 'test') {
      const result = await telegram.sendTest(config());
      return { ok: result.ok, title: 'Telegram', body: result.ok ? 'test report sent.' : result.error || 'failed to send.', value: result };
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
      title: 'local model',
      body: [
        `Status  : ${info.available ? 'available' : 'inactive'}`,
        `Mode    : ${info.mode}`,
        `model   : ${info.modelName || info.model || '-'}`,
        `Runtime : ${info.binary}`,
        `context : ${info.context} · threads ${info.threads} · max ${info.maxTokens}`,
        info.reason || '',
        '',
        'Set path: /autonomy model path /path/model.gguf',
        'Set URL : /autonomy model URL http://127.0.0.1:8080/completion',
      ].filter(Boolean).join('\n'),
      value: info,
    };
  }
  if (action === 'termux') {
    const value = termux.status();
    return {
      ok: true,
      title: 'Termux policy',
      body: `Termux: ${value.termux ? 'yes' : 'no'}\nBattery: ${value.battery ? `${value.battery.percentage}% (${value.battery.charging ? 'charging' : 'battery'})` : 'unavailable'}\nNetwork: ${value.network ? `${value.network.connected ? 'connected' : 'offline'}${value.network.metered ? ' · metered' : ''}` : 'unavailable'}`,
      value,
    };
  }
  if (action === 'incidents') {
    if (parts[0] === 'mine') {
      const result = incidents.mineSkills({ minOccurrences: config().incidents?.minOccurrences });
      return { ok: true, title: 'Incident miner', body: `Incident: ${result.incidents}\nSkill created: ${result.created.length}\n${result.created.map((item) => `- ${item.name} (${item.count}x)`).join('\n')}`, value: result };
    }
    const items = incidents.list(30);
    return { ok: true, title: 'Incidents', body: items.length ? items.map((item) => `${item.feature} · ${item.count}x · ${item.summary || ''}`).join('\n') : 'No incident.', value: items };
  }
  if (action === 'routine') {
    if (parts[0] === 'run') {
      const name = parts.slice(1).join(' ');
      const report = await routines.runRoutine(name);
      await publish(report);
      return { ok: report.status !== 'failed', title: `Routine ${name}`, body: reports.render(report), value: report };
    }
    const items = routines.list();
    return { ok: true, title: 'Routines', body: items.length ? items.map((item) => `${item.name} · ${item.steps.length} langkah · ${item.intervalMs || 'default'}ms`).join('\n') : 'No routine. Tambahkan in memory/autonomy/routines.json.', value: items };
  }
  if (action === 'config') {
    return { ok: true, title: 'Autonomy config', body: JSON.stringify(config(), null, 2), value: config() };
  }
  return { ok: false, title: 'Autonomy', body: 'Aksi: status, start, stop, run <fitur>, jobs, report, Telegram [test], model, termux, incidents [mine], routine [run <name>], config' };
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
