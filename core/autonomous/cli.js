'use strict';

require('../../utils/runtime_paths').install();

const autonomy = require('./index');
const service = require('./service');

async function main(argv) {
  const [command = 'status', ...rest] = argv;
  await autonomy.init();
  if (command === 'status') {
    console.log(JSON.stringify(await autonomy.status(), null, 2));
    return 0;
  }
  if (command === 'start') {
    await autonomy.start({ broadcast: (type, payload) => console.log(`[${type}]`, JSON.stringify(payload).slice(0, 300)) });
    console.log(JSON.stringify(autonomy.status(), null, 2));
    const shutdown = () => { try { autonomy.stop(); } catch {} process.exit(0); };
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
    setInterval(() => {}, 1 << 30);
    return 0;
  }
  if (command === 'stop') {
    console.log(JSON.stringify(autonomy.stop()));
    return 0;
  }
  if (command === 'event') {
    const payload = rest.length ? JSON.parse(rest.join(' ')) : { type: 'schedule', label: 'manual' };
    console.log(JSON.stringify(await autonomy.ingest(payload), null, 2));
    return 0;
  }
  if (command === 'brief') {
    const task = autonomy.tasks.create({ title: 'Morning brief', zone: 'GREEN', payload: { kind: 'morning_brief' } });
    console.log(JSON.stringify(await autonomy.runTask(task), null, 2));
    return 0;
  }
  if (command === 'service') {
    const action = rest[0] || 'status';
    const fn = service[action];
    if (typeof fn !== 'function') { console.error('aksi service: install|uninstall|status'); return 1; }
    console.log(JSON.stringify(fn(), null, 2));
    return 0;
  }
  if (command === 'vn') {
    const text = rest.join(' ') || 'Halo, ini pesan suara dari EXELYN.';
    const record = await autonomy.vn.createVoiceNote(text);
    console.log(JSON.stringify({ id: record.id, path: record.path, durationMs: record.durationMs, bytes: record.bytes, engine: record.engine }, null, 2));
    return 0;
  }
  console.error(`perintah tidak dikenal: ${command}`);
  return 1;
}

main(process.argv.slice(2)).then((code) => process.exit(code)).catch((err) => {
  console.error(err.stack || err.message);
  process.exit(1);
});
