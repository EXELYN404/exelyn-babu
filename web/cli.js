#!/usr/bin/env node
'use strict';

const service = require('./service');

function print(result) {
  if (result.ok) {
    console.log(`EXELYN Web Workbench: ${result.url}`);
    if (result.pid) console.log(`PID: ${result.pid}`);
    console.log(result.alreadyRunning ? 'Status: sudah berjalan' : 'Status: berjalan di latar belakang');
    return 0;
  }
  console.error(`Gagal menjalankan Web Workbench: ${result.error || 'unknown error'}`);
  if (result.log) console.error(result.log);
  return 1;
}

async function main() {
  const command = String(process.argv[2] || 'start').toLowerCase();
  const open = !process.argv.includes('--no-open');
  const autostart = !process.argv.includes('--no-autostart');

  if (command === 'start' || command === 'open') {
    return print(await service.start({ open, autostart }));
  }
  if (command === 'uninstall') {
    const result = service.uninstallAutostart();
    console.log(result.ok ? 'Autostart Web Workbench dihapus.' : result.error);
    return result.ok ? 0 : 1;
  }
  if (command === 'stop') {
    const result = await service.stop();
    console.log(result.ok ? (result.stopped ? 'Web Workbench dihentikan.' : 'Web Workbench tidak berjalan.') : result.error);
    return result.ok ? 0 : 1;
  }
  if (command === 'status') {
    const state = await service.status();
    console.log(JSON.stringify(state, null, 2));
    return state.running ? 0 : 1;
  }
  console.error('Usage: exelyn web [start|stop|status|uninstall] [--no-open] [--no-autostart]');
  return 2;
}

main().then((code) => process.exit(code)).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
