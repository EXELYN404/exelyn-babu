'use strict';

const fs = require('fs');
const path = require('path');
const security = require('./security_analyzer');

const WRITE = /^(write_file|write_json|edit_file|append_file|prepend_file|insert_file|apply_patch|multi_edit|replace_in_files|delete_file|move_file|copy_file|make_dir|remove_dir)$/;
const EXEC = /^(run_command|run_script|shell_session|bash|terminal|git_commit|git_push)$/;

function enabled(ctx = {}) {
  return process.env.EXELYN_WORLD_MODEL !== '0' && ctx.worldModel !== false;
}

function targets(args = {}) {
  return [args.path, args.file, args.target, args.source, args.from, args.to, args.destination]
    .filter((value) => value != null && String(value).trim())
    .map(String);
}

function predict(tool, args = {}, ctx = {}) {
  if (!enabled(ctx)) return { ok: true, enabled: false, risk: 'LOW', warnings: [] };
  const analysis = security.analyze(tool, args, ctx);
  const workspace = path.resolve(ctx.workspace || process.cwd());
  const paths = targets(args).map((value) => {
    const absolute = path.isAbsolute(value) ? path.resolve(value) : path.resolve(workspace, value);
    return {
      value,
      absolute,
      inside: absolute === workspace || absolute.startsWith(workspace + path.sep),
      exists: fs.existsSync(absolute),
      sensitive: security.isSensitivePath(value),
    };
  });
  const warnings = [...analysis.reasons];
  if (WRITE.test(String(tool)) && paths.some((item) => item.exists)) warnings.push('write akan menimpa file yang sudah ada');
  if (paths.some((item) => item.sensitive)) warnings.push('target menyentuh file sensitif');
  if (paths.some((item) => !item.inside) && !ctx.fullAccess) warnings.push('target di luar workspace');
  const command = String(args.command || args.cmd || args.script || '');
  if (EXEC.test(String(tool)) && /(^|\s)(rm|mv|cp|chmod|chown|git\s+(reset|clean|push))/.test(command)) {
    warnings.push('command dapat mengubah state secara luas');
  }
  const risk = analysis.risk || 'LOW';
  const dryRun = {};
  if (String(tool) === 'write_file' && paths[0]) {
    const target = paths[0];
    const content = String(args.content == null ? '' : args.content);
    dryRun.action = target.exists ? 'overwrite' : 'create';
    dryRun.bytes = Buffer.byteLength(content);
    dryRun.lines = content ? content.split('\n').length : 0;
    if (target.exists) {
      try {
        const previous = fs.readFileSync(target.absolute, 'utf8');
        dryRun.previousBytes = Buffer.byteLength(previous);
        dryRun.deltaBytes = dryRun.bytes - dryRun.previousBytes;
      } catch {}
    }
  } else if (String(tool) === 'delete_file' && paths[0]) {
    dryRun.action = paths[0].exists ? 'delete' : 'missing';
    dryRun.bytes = paths[0].exists ? fs.statSync(paths[0].absolute).size : 0;
  } else if (EXEC.test(String(tool))) {
    dryRun.action = 'execute';
    dryRun.command = command.slice(0, 240);
  }
  return {
    ok: true,
    enabled: true,
    tool: String(tool),
    risk,
    score: risk === 'HIGH' ? 0.92 : risk === 'MEDIUM' ? 0.58 : 0.16,
    requiresApproval: Boolean(analysis.requiresConfirmation || risk === 'HIGH'),
    warnings: [...new Set(warnings)],
    blastRadius: [...new Set(paths.map((item) => item.absolute))],
    paths,
    dryRun,
    command: command.slice(0, 240),
    summary: `${risk} · ${String(tool)}${paths.length ? ` · ${paths.map((item) => item.value).join(', ')}` : ''}`,
  };
}

function gate(prediction, ctx = {}) {
  if (!prediction?.enabled || prediction.risk !== 'HIGH') return { ok: true, prediction };
  if (ctx.fullAccess || ctx.worldModelGate === false) return { ok: true, prediction };
  if (ctx.worldModelGate === true) {
    return { ok: false, reason: `WORLD MODEL: high-risk action requires approval: ${prediction.summary}` , prediction };
  }
  return { ok: true, prediction, warning: prediction.summary };
}

module.exports = { enabled, predict, gate, targets };
