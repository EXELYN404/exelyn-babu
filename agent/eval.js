'use strict';

const trace = require('./trace');

function summarize(id) {
  const events = trace.read(id, 10000);
  if (!events.length) return { ok: false, error: `Trace tidak ditemukan: ${id}` };
  const tools = events.filter((event) => event.type === 'tool_start' || event.type === 'tool');
  const errors = events.filter((event) => event.type === 'error' || event.type === 'tool_error');
  const final = events.slice().reverse().find((event) => event.type === 'final');
  return {
    ok: true,
    id,
    events: events.length,
    tools: tools.length,
    errors: errors.length,
    durationMs: events.length > 1 ? events[events.length - 1].ts - events[0].ts : 0,
    final: final || null,
  };
}

function format(summary) {
  if (!summary.ok) return summary.error;
  return [
    `trace: ${summary.id}`,
    `events: ${summary.events} · tools: ${summary.tools} · errors: ${summary.errors} · duration: ${(summary.durationMs / 1000).toFixed(1)}s`,
    summary.final ? `final: ${summary.final.ok ? 'ok' : 'fail'} · ${String(summary.final.output || summary.final.error || '').slice(0, 500)}` : 'final: (tidak ada)',
  ].join('\n');
}

function replay(id, io = {}) {
  const events = trace.read(id, 10000);
  const write = io.write || ((line) => process.stdout.write(line));
  if (!events.length) {
    (io.writeErr || ((line) => process.stderr.write(line)))(`Trace tidak ditemukan: ${id}\n`);
    return 1;
  }
  for (const event of events) {
    write(`${new Date(event.ts).toISOString()} ${event.type} ${event.tool || ''} ${String(event.text || event.output || event.message || '').replace(/\s+/g, ' ').slice(0, 240)}\n`);
  }
  return 0;
}

module.exports = { summarize, format, replay };
