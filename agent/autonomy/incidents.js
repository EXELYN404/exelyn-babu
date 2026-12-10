'use strict';

const crypto = require('crypto');
const skills = require('../skills');
const store = require('./store');

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/[a-f0-9]{12,}/g, '<hex>')
    .replace(/\b\d{4,}\b/g, '<num>')
    .replace(/(?:\/[\w.-]+){2,}/g, '<path>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

function signature(feature, error) {
  return crypto.createHash('sha256').update(`${feature}:${normalize(error)}`).digest('hex').slice(0, 16);
}

function record(report) {
  if (!report || report.status !== 'failed') return null;
  const items = store.listIncidents();
  const sig = signature(report.feature, `${report.error || ''}\n${report.summary || ''}`);
  const existing = items.find((item) => item.signature === sig);
  const now = new Date().toISOString();
  if (existing) {
    existing.count += 1;
    existing.lastSeen = now;
    existing.reportId = report.id;
    existing.summary = report.summary;
    existing.error = report.error || existing.error;
    store.writeIncidents(items);
    return existing;
  }
  const incident = {
    id: `${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    signature: sig,
    feature: report.feature,
    count: 1,
    firstSeen: now,
    lastSeen: now,
    reportId: report.id,
    summary: report.summary,
    error: report.error || '',
    actions: report.actions || [],
  };
  items.push(incident);
  store.writeIncidents(items);
  return incident;
}

function list(limit = 30) {
  return store.listIncidents().slice(-limit).reverse();
}

function mineSkills(options = {}) {
  const min = Number(options.minOccurrences ?? store.getConfig().incidents.minOccurrences) || 2;
  const incidents = store.listIncidents().filter((item) => item.count >= min);
  const created = [];
  for (const incident of incidents) {
    const slug = `autonomy-${incident.feature}`.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
    const name = `Autonomy ${incident.feature}`;
    const body = `# ${name}

Use when the autonomy feature \`${incident.feature}\` fails with the same signature.

## When to Use
- Ada kegagalan berulang pada ${incident.feature}
- Error cocok dengan signature \`${incident.signature}\`

## Procedure
1. Baca error terakhir dan cocokkan dengan signature.
2. Cek konfigurasi, dependency, permission, dan jaringan.
3. Jalankan fitur lagi setelah memperbaiki penyebab.
4. Verifikasi hasil lewat report TUI/Telegram.

## Verification
- Pastikan report berikutnya berstatus sukses.
- Jangan menandai selesai tanpa bukti command/test.

## Pitfalls
- ${incident.error || incident.summary || 'Kegagalan tidak memiliki detail.'}
- Terjadi ${incident.count} kali sejak ${incident.firstSeen}.

## Notes
Dibuat otomatis oleh Exelyn Babu dari incident miner.
`;
    if (skills.find(slug)) continue;
    const result = skills.save({
      name,
      slug,
      description: `Recovery playbook untuk kegagalan ${incident.feature}.`,
      tags: ['autonomy', 'incident', incident.feature],
      author: 'Exelyn Babu',
      auto: true,
      content: body,
    });
    if (result.ok) created.push({ slug, name, count: incident.count });
  }
  return { ok: true, created, incidents: incidents.length };
}

module.exports = { record, list, mineSkills, normalize, signature };
