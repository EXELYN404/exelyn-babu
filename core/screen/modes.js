'use strict';

const MODES = {
  background: {
    id: 'background',
    label: 'Background',
    summary: 'Bekerja di dalam aplikasi target tanpa menggerakkan kursor utama.',
    movesCursor: false,
    injectsInput: true,
    overlay: false,
    executes: true,
  },
  drive: {
    id: 'drive',
    label: 'Drive',
    summary: 'Mengendalikan mouse dan keyboard secara langsung.',
    movesCursor: true,
    injectsInput: true,
    overlay: false,
    executes: true,
  },
  guide: {
    id: 'guide',
    label: 'Guide',
    summary: 'Menunjuk dan melingkari elemen tanpa melakukan klik.',
    movesCursor: false,
    injectsInput: false,
    overlay: true,
    executes: false,
  },
  'dry-run': {
    id: 'dry-run',
    label: 'Dry-Run',
    summary: 'Simulasi aman: rencana aksi ditampilkan tanpa dijalankan.',
    movesCursor: false,
    injectsInput: false,
    overlay: false,
    executes: false,
  },
};

const ALIASES = {
  background: 'background',
  bg: 'background',
  drive: 'drive',
  control: 'drive',
  guide: 'guide',
  point: 'guide',
  dry: 'dry-run',
  'dry-run': 'dry-run',
  dryrun: 'dry-run',
  simulate: 'dry-run',
};

function list() {
  return Object.values(MODES).map((mode) => ({ ...mode }));
}

function resolve(value, fallback = 'dry-run') {
  const key = String(value || '').trim().toLowerCase();
  return MODES[ALIASES[key] || key] || MODES[fallback];
}

function isMode(value) {
  const key = String(value || '').trim().toLowerCase();
  return Boolean(MODES[ALIASES[key] || key]);
}

module.exports = { MODES, list, resolve, isMode };
