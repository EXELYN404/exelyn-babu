'use strict';

const git = require('../git_workflow');

function preview(options = {}) {
  const changes = git.changes(options);
  if (!changes.ok) return changes;
  return {
    ok: true,
    branch: changes.branch,
    total: changes.total,
    added: changes.added,
    removed: changes.removed,
    files: changes.files,
    suggestedTitle: changes.total
      ? `chore: ${changes.files.slice(0, 2).map((file) => file.path).join(', ')}${changes.total > 2 ? ' +' + (changes.total - 2) : ''}`
      : '',
    suggestedBody: changes.stat || 'Tidak ada perubahan.',
  };
}

async function run(options = {}) {
  if (!options.yes) {
    return { ok: false, error: 'PR factory butuh konfirmasi. Jalankan /pr-factory --yes.', preview: preview(options) };
  }
  const info = git.changes(options);
  if (!info.ok) return info;
  if (!info.total) return { ok: false, error: 'Tidak ada perubahan untuk dijadikan PR.' };
  let branch = info.branch;
  const base = options.base || 'main';
  if (branch === base || branch === 'master') {
    branch = `exelyn/auto-${Date.now().toString(36)}`;
    const created = git.git(['checkout', '-b', branch], options);
    if (!created.ok) return created;
  }
  const message = options.message || options.title || `chore: autonomous update ${new Date().toISOString().slice(0, 10)}`;
  const committed = git.commit({ ...options, message, all: true });
  if (!committed.ok) return committed;
  const pr = (options.createPr || git.createPr)({
    ...options,
    base,
    title: options.title || message,
    body: options.body || `Autonomous PR from Exelyn Babu.\n\n${info.stat}`,
    draft: options.draft !== false,
  });
  return { ...pr, commit: committed.hash, branch };
}

module.exports = { preview, run };
