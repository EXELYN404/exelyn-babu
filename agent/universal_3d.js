'use strict';

// Universal 3D pipeline: research -> synthesis -> visual self-correction.
// Every stage is emitted on the sculta event channel so the web viewport can
// show the real progress of a build instead of a spinner.

const stages = require('./sculta_stages');

const STAGES = [
  { id: 'research', index: 1, total: 3, label: 'RISET SPESIFIKASI' },
  { id: 'synthesis', index: 2, total: 3, label: 'SINTESIS KOMPONEN' },
  { id: 'visual', index: 3, total: 3, label: 'VALIDASI VISUAL' },
];

const MAX_VISUAL_ROUNDS = 3;

function stageOf(id) {
  return STAGES.find((entry) => entry.id === id) || STAGES[0];
}

function emitStage(state, id, status, detail) {
  const stage = stageOf(id);
  if (state) {
    state.pipeline = state.pipeline || {};
    state.pipeline[id] = { status, detail: String(detail || '').slice(0, 240), at: Date.now() };
  }
  stages.emitScultaEvent({
    type: 'sculta:pipeline',
    stage: stage.id,
    index: stage.index,
    total: stage.total,
    label: stage.label,
    status,
    detail: String(detail || '').slice(0, 240),
  });
}

function researchStart(state) {
  emitStage(state, 'research', 'active', 'Mencari dimensi dan ciri fisik nyata objek…');
}

function researchDone(state, spec) {
  if (!spec) return;
  const size = Array.isArray(spec.size) ? spec.size.join(' × ') : '';
  emitStage(state, 'research', 'done', `${(spec.parts || []).length} komponen · ${size} mm`);
}

function synthesisStart(state, spec) {
  const count = spec && Array.isArray(spec.parts) ? spec.parts.length : 0;
  emitStage(state, 'synthesis', 'active', `Menyusun ${count} komponen parametrik di Sculta…`);
}

function synthesisDone(state, result) {
  const parts = result && result.parts ? `${result.parts} parts` : '';
  const tris = result && result.tris ? `${result.tris} tris` : '';
  emitStage(state, 'synthesis', 'done', [parts, tris].filter(Boolean).join(' · '));
}

function visualStart(state) {
  emitStage(state, 'visual', 'active', 'Membandingkan render dengan bentuk asli objek…');
}

function visualDone(state, critic) {
  if (!critic) return;
  if (critic.skipped) {
    emitStage(state, 'visual', 'skipped', critic.reason || 'Model vision tidak tersedia');
    return;
  }
  const score = Number.isFinite(critic.score) ? `${critic.score}/100` : '';
  emitStage(state, 'visual', critic.ok ? 'done' : 'retry', [score, (critic.issues || [])[0]].filter(Boolean).join(' · '));
}

function bboxOf(part) {
  const [x, y, z] = part.pos;
  const [sx, sy, sz] = part.size;
  return {
    min: [x - sx / 2, y - sy / 2, z - sz / 2],
    max: [x + sx / 2, y + sy / 2, z + sz / 2],
  };
}

function volumeOf(part) {
  return part.size[0] * part.size[1] * part.size[2];
}

// Static checks that catch the usual decomposition mistakes before any code runs:
// too few parts, parts floating in the middle of the body, duplicate names.
function specWarnings(spec) {
  const parts = (spec && spec.parts) || [];
  const warnings = [];
  if (parts.length < 6) warnings.push(`only ${parts.length} parts; a real object needs 6-15 named components`);
  if (parts.length > 15) warnings.push(`${parts.length} parts is a lot; merge small details to stay under 15`);
  const names = new Set();
  for (const part of parts) {
    if (names.has(part.name)) warnings.push(`duplicate part name "${part.name}"`);
    names.add(part.name);
  }
  if (parts.length && Array.isArray(spec.size)) {
    const union = parts.reduce((box, part) => {
      const next = bboxOf(part);
      return {
        min: [0, 1, 2].map((axis) => Math.min(box.min[axis], next.min[axis])),
        max: [0, 1, 2].map((axis) => Math.max(box.max[axis], next.max[axis])),
      };
    }, { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
    const measured = [0, 1, 2].map((axis) => union.max[axis] - union.min[axis]);
    const off = measured.filter((value, axis) => Math.abs(value - spec.size[axis]) > 3);
    if (off.length) warnings.push(`parts span ${measured.map((value) => Math.round(value)).join(' x ')} mm but the spec says ${spec.size.join(' x ')} mm; make the numbers agree`);
  }
  // Interpenetrating parts are merged into one mesh by the engine, which hides
  // them from verification. Touching is fine, overlapping is not.
  const main = parts.find((part) => part.role === 'body') || parts.slice().sort((a, b) => volumeOf(b) - volumeOf(a))[0];
  for (let i = 0; i < parts.length; i += 1) {
    for (let j = i + 1; j < parts.length; j += 1) {
      // The builder cuts a seat for parts sunk into the body; two detail parts
      // that overlap each other are merged and then fail verification.
      if (parts[i] === main || parts[j] === main) continue;
      const a = bboxOf(parts[i]);
      const b = bboxOf(parts[j]);
      const overlap = [0, 1, 2].every((axis) => Math.min(a.max[axis], b.max[axis]) - Math.max(a.min[axis], b.min[axis]) > 0.5);
      if (overlap) warnings.push(`parts "${parts[i].name}" and "${parts[j].name}" overlap; merged meshes cannot be verified, keep them touching but not interpenetrating`);
    }
  }
  const body = main;
  if (body) {
    const bodyBox = bboxOf(body);
    for (const part of parts) {
      if (part === body) continue;
      const box = bboxOf(part);
      const tol = 0.75;
      const near = (a, b) => Math.abs(a - b) <= tol;
      const inside = [0, 1, 2].every((axis) => box.min[axis] >= bodyBox.min[axis] - tol && box.max[axis] <= bodyBox.max[axis] + tol);
      const touches = [0, 1, 2].some((axis) => near(box.min[axis], bodyBox.min[axis]) || near(box.max[axis], bodyBox.max[axis]));
      if (inside && !touches) warnings.push(`part "${part.name}" floats inside ${body.name} and never touches a surface`);
    }
  }
  return warnings;
}

function visualRounds(state) {
  return Number((state && state.visualRounds) || 0);
}

function nextVisualRound(state) {
  if (!state) return 1;
  state.visualRounds = visualRounds(state) + 1;
  return state.visualRounds;
}

// Completion gate: a reference build is only finished when the vision critic
// accepted the render, or when it was unavailable, or when the retry budget is
// exhausted (so a flaky critic can never trap the turn).
function gate(state) {
  if (!state || !state.scultaUsed) return { ok: true };
  const critic = state.visualCritic;
  if (!critic) {
    return {
      ok: false,
      kind: 'visual',
      message: [
        'NO VISUAL CHECK: the model was built but the render was never reviewed against the real object.',
        'Call sculta_model again with the same reference so the render is captured and reviewed, then fix what the critic lists.',
      ].join('\n'),
    };
  }
  if (critic.ok || critic.skipped) return { ok: true };
  if (visualRounds(state) >= MAX_VISUAL_ROUNDS) return { ok: true };
  return {
    ok: false,
    kind: 'visual',
    message: [
      `VISUAL MISMATCH (round ${visualRounds(state)}/${MAX_VISUAL_ROUNDS}): the render does not match the real object yet.`,
      ...(critic.issues || []).slice(0, 6).map((issue) => `- ${issue}`),
      ...(critic.fixes || []).slice(0, 6).map((fix) => `- fix: ${fix}`),
      'Correct the reference numbers (model_reference action=save with better sizes/positions) or rebuild with better geometry, then rebuild.',
      'Give each part the shape that matches the real object: profile with hollow and wall for a vessel, cone for a spout, dome for a cap, sweep for a curved handle, loop for a closed handle, rod for a straight handle, ellipsoid for a bowl.',
    ].join('\n'),
  };
}

module.exports = {
  STAGES,
  MAX_VISUAL_ROUNDS,
  emitStage,
  researchStart,
  researchDone,
  synthesisStart,
  synthesisDone,
  visualStart,
  visualDone,
  specWarnings,
  visualRounds,
  nextVisualRound,
  gate,
};
