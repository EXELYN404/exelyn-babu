'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const DEFAULT_BIN = path.join(__dirname, '..', 'tools', 'sculta', process.platform === 'win32' ? 'sculta.exe' : 'sculta');

const listeners = new Set();

function onScultaEvent(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emitScultaEvent(event) {
  const payload = { ...event, ts: Date.now() };
  for (const listener of listeners) {
    try { listener(payload); } catch {}
  }
  const file = process.env.EXELYN_EVENT_FILE;
  if (!file) return payload;
  try { fs.appendFileSync(file, `${JSON.stringify(payload)}\n`); } catch {}
  return payload;
}

function splitStatements(script) {
  const statements = [];
  let current = '';
  for (const line of String(script || '').split('\n')) {
    const trimmed = line.trim();
    const isContinuation = /^\s/.test(line) || trimmed.startsWith('|') || trimmed.startsWith('.');
    const startsNew = /^[A-Za-z_][\w.]*\s*[=(]/.test(trimmed);
    if (startsNew && current.trim() && !isContinuation) {
      statements.push(current);
      current = line;
    } else {
      current += (current ? '\n' : '') + line;
    }
  }
  if (current.trim()) statements.push(current);
  return statements.filter((item) => item.trim() && !item.trim().startsWith('#') && !item.trim().startsWith('//'));
}

const GEO_VERBS = new Set([
  'gear', 'cyl', 'circle', 'box', 'cube', 'sphere', 'cone', 'torus', 'tube', 'ring',
  'prism', 'wedge', 'poly', 'polygon', 'add', 'union', 'cut', 'subtract', 'difference',
  'intersect', 'radial', 'pattern', 'mirror', 'loft', 'sweep', 'revolve', 'extrude',
  'shell', 'fillet', 'chamfer', 'text', 'mesh', 'import', 'hull', 'minkowski',
]);

function callName(code) {
  const match = String(code).trim().match(/^([A-Za-z_][\w]*)\s*\(/);
  return match ? match[1].toLowerCase() : '';
}

function classify(code) {
  const body = String(code).toLowerCase();
  if (/\b(cut|subtract|difference|diff)\s*\(/.test(body)) return 'boolean';
  if (/\b(add|union|merge)\s*\(/.test(body)) return 'boolean';
  if (/\bradial\s*\(/.test(body)) return 'pattern';
  if (/\b(pattern|array|mirror|loft|sweep|revolve)\s*\(/.test(body)) return 'feature';
  if (/\b(cyl|box|cube|sphere|cone|torus|gear|ring|tube|prism|wedge|poly)\s*\(/.test(body)) return 'primitive';
  return 'feature';
}

function labelFor(code) {
  const line = String(code).split('\n')[0].trim();
  return line.length > 68 ? `${line.slice(0, 65)}…` : line;
}

function planStages(script) {
  const statements = splitStatements(script);
  const preamble = [];
  const parts = [];
  for (const statement of statements) {
    const trimmed = statement.trim();
    const literal = /^[A-Za-z_][\w]*\s*=\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?)\s*;?$/.test(trimmed);
    const assignsPart = !literal && (/^[A-Za-z_][\w]*\s*=/.test(trimmed) || GEO_VERBS.has(callName(trimmed)));
    if (!assignsPart) preamble.push(trimmed);
    else parts.push(trimmed);
  }
  if (!parts.length) return { preamble, stages: [] };
  const stages = parts.map((code, offset) => {
    const prefix = parts.slice(0, offset + 1);
    // Sculta hides `_` locals from scene export, so expose the newest part
    // under a visible name for every intermediate stage.
    if (/^_[A-Za-z_\w]*\s*=/.test(code.trim())) {
      prefix[prefix.length - 1] = code.replace(/^(_[A-Za-z_\w]*)(\s*=)/, `stage_${offset + 1}$2`);
    }
    return {
      index: offset + 1,
      total: parts.length,
      code: [...preamble, ...prefix].join('\n'),
      line: [...preamble, ...prefix].length,
      label: labelFor(code),
      kind: classify(code),
    };
  });
  return { preamble, stages };
}

function runSculta(bin, code, outputs, { timeout = 120000 } = {}) {
  const args = ['eval', '--scene', '--json'];
  for (const file of outputs.meshes || []) args.push('--out', file);
  if (outputs.render) args.push('--render', outputs.render, '--size', '768');
  args.push('-');
  return new Promise((resolve) => {
    const started = Date.now();
    const child = execFile(bin, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      const ms = Date.now() - started;
      const report = parseReport(stdout);
      if (err) {
        const detail = String(stderr || stdout || err.message).slice(0, 600);
        resolve({ ok: false, error: detail, ms });
        return;
      }
      resolve({ ok: true, ms, report });
    });
    child.stdin.end(code);
  });
}

function parseReport(stdout) {
  const lines = String(stdout || '').split('\n').map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line.startsWith('{')) continue;
    try {
      const data = JSON.parse(line);
      const parts = data.parts && typeof data.parts === 'object' ? Object.values(data.parts) : [];
      const sizes = parts.map((part) => part.size).filter((size) => Array.isArray(size) && size.length === 3);
      const size = sizes.length
        ? [0, 1, 2].map((axis) => Math.max(...sizes.map((entry) => Number(entry[axis]) || 0)))
        : null;
      const partList = Object.entries(data.parts || {}).map(([name, part]) => ({
        name,
        size: Array.isArray(part.size) ? part.size : null,
        bbox_min: Array.isArray(part.bbox_min) ? part.bbox_min : null,
        bbox_max: Array.isArray(part.bbox_max) ? part.bbox_max : null,
        watertight: part.watertight,
        tris: Number(part.tris) || 0,
      }));
      return {
        size,
        verts: parts.reduce((total, part) => total + (Number(part.verts) || 0), 0),
        tris: parts.reduce((total, part) => total + (Number(part.tris) || 0), 0),
        watertight: parts.every((part) => part.watertight !== false),
        parts: parts.length,
        partList,
        elapsedMs: Number(data.elapsed_ms) || null,
      };
    } catch {
      continue;
    }
  }
  return null;
}

function uniqueId(name) {
  const safe = String(name || 'model').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'model';
  return `${Date.now().toString(36)}-${safe}`;
}

/**
 * Builds a Sculta-Pipe script stage by stage, exporting a mesh after every stage
 * and reporting progress through `onStage`. The final stage also writes printable
 * and CAD formats plus the source script.
 */
async function buildProgressive(options) {
  const {
    script,
    name = 'model',
    outDir,
    stageDir,
    bin = process.env.SCULTA_BIN || DEFAULT_BIN,
    onStage = () => {},
    formats = ['glb', 'stl', 'step'],
  } = options;

  const source = String(script || '').trim();
  const plan = planStages(source);
  if (!plan.stages.length) {
    return { ok: false, error: 'script kosong', stages: [] };
  }
  if (!fs.existsSync(bin)) {
    return { ok: false, error: `Sculta binary not found at ${bin}. Run: node scripts/install-sculta.js`, stages: [] };
  }

  const id = options.id || uniqueId(name);
  const stageRoot = stageDir || path.join(outDir, 'stages', id);
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(stageRoot, { recursive: true });

  const buildStarted = Date.now();
  const stages = [];
  for (const stage of plan.stages) {
    const isFinal = stage.index === stage.total;
    const fileBase = `stage-${stage.index}`;
    const glb = path.join(stageRoot, `${fileBase}.glb`);
    const png = path.join(stageRoot, `${fileBase}.png`);
    const outputs = { meshes: [glb], render: png };
    const final = { glb: path.join(outDir, `${id}.glb`), png: path.join(outDir, `${id}.png`) };
    const extra = { stl: path.join(outDir, `${id}.stl`), step: path.join(outDir, `${id}.step`) };
    if (isFinal) {
      outputs.meshes = [final.glb];
      if (formats.includes('stl')) outputs.meshes.push(extra.stl);
      if (formats.includes('step')) outputs.meshes.push(extra.step);
      outputs.render = final.png;
    }

    const result = await runSculta(bin, stage.code, outputs);
    const entry = {
      index: stage.index,
      total: stage.total,
      label: stage.label,
      kind: stage.kind,
      line: stage.line,
      ok: result.ok,
      error: result.ok ? '' : result.error,
      ms: result.ms,
      size: result.ok && result.report ? result.report.size : null,
      verts: result.ok && result.report ? result.report.verts : 0,
      tris: result.ok && result.report ? result.report.tris : 0,
      parts: result.ok && result.report ? result.report.parts : 0,
      partList: result.ok && result.report ? result.report.partList : [],
      glb: result.ok ? (isFinal ? final.glb : glb) : '',
      png: result.ok ? (isFinal ? final.png : png) : '',
    };
    if (result.ok && isFinal) entry.extra = extra;
    stages.push(entry);
    onStage(entry);
  }

  const completed = stages.filter((stage) => stage.ok);
  const last = completed[completed.length - 1];
  if (!last) {
    return { ok: false, error: stages.find((s) => s.error)?.error || 'tidak ada langkah yang berhasil', stages, totalMs: Date.now() - buildStarted, id };
  }
  if (!last.extra) {
    return { ok: false, error: 'langkah final gagal', stages, totalMs: Date.now() - buildStarted, id };
  }

  const scriptFile = path.join(outDir, `${id}.sculta`);
  fs.writeFileSync(scriptFile, `${source}\n`, 'utf8');

  const stageFiles = completed.filter((stage) => stage.glb && stage !== last);

  return {
    ok: true,
    id,
    name: `${id}`,
    glb: path.join(outDir, `${id}.glb`),
    png: path.join(outDir, `${id}.png`),
    stl: fs.existsSync(last.extra.stl) ? last.extra.stl : '',
    step: fs.existsSync(last.extra.step) ? last.extra.step : '',
    sculta: scriptFile,
    size: last.size,
    verts: last.verts,
    tris: last.tris,
    partList: last.partList || [],
    parts: last.parts || 0,
    totalMs: Date.now() - buildStarted,
    stages: stageFiles.map((stage) => ({ index: stage.index, total: stage.total, label: stage.label, kind: stage.kind, ok: stage.ok, glb: stage.glb, png: stage.png, ms: stage.ms })),
    totalStages: plan.stages.length,
  };
}

function toWebPath(file) {
  if (!file) return '';
  const relative = path.relative(path.join(__dirname, '..', 'memory', 'sculta'), file);
  if (relative.startsWith('..')) return '';
  return `/models/${relative.split(path.sep).join('/')}`;
}

module.exports = {
  buildProgressive,
  planStages,
  splitStatements,
  classify,
  parseReport,
  toWebPath,
  emitScultaEvent,
  onScultaEvent,
  uniqueId,
  DEFAULT_BIN,
};
