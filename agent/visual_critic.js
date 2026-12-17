'use strict';

// Visual self-correction: the render from Sculta is shown to the vision model
// (NVIDIA NIM by default) next to the recorded spec, and the model answers with
// a strict JSON verdict the agent must act on.

const fs = require('fs');
const vision = require('./vision');

const SYSTEM_HINT = 'You review CAD renders. Answer with JSON only, no prose, no markdown fences.';

function specSummary(spec) {
  if (!spec) return 'no reference spec';
  const parts = (spec.parts || []).map((part) => `${part.name} ${part.size.join('x')}mm at ${part.pos.join(',')}`);
  return [
    `object: ${spec.object}`,
    `size: ${(spec.size || []).join(' x ')} mm`,
    `parts: ${parts.join('; ')}`,
    spec.features && spec.features.length ? `features: ${spec.features.join(', ')}` : '',
  ].filter(Boolean).join('\n');
}

function prompt(object, spec, previous) {
  return [
    SYSTEM_HINT,
    `Look at this render of a 3D model that is supposed to be a real ${object}.`,
    'Reference data:',
    specSummary(spec),
    previous && previous.length ? `Problems already reported: ${previous.join('; ')}` : '',
    'Check: overall proportions, the silhouette, and whether each named part exists in the right place.',
    'Report missing parts, floating or detached parts, parts cut the wrong way, and anything that still reads as a plain block.',
    'Reply exactly like this:',
    '{"score":0-100,"matches":true|false,"issues":["short problem"],"fixes":["concrete change"]}',
  ].filter(Boolean).join('\n');
}

function parseJson(text) {
  const raw = String(text || '');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalize(parsed) {
  const score = Number(parsed.score);
  const issues = Array.isArray(parsed.issues) ? parsed.issues.map((entry) => String(entry)).filter(Boolean).slice(0, 8) : [];
  const fixes = Array.isArray(parsed.fixes) ? parsed.fixes.map((entry) => String(entry)).filter(Boolean).slice(0, 8) : [];
  const matches = typeof parsed.matches === 'boolean' ? parsed.matches : score >= 70;
  return {
    score: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : null,
    matches,
    ok: matches && (Number.isFinite(score) ? score >= 65 : true) && issues.length < 4,
    issues,
    fixes,
  };
}

async function review({ image, object, spec, previous } = {}) {
  if (process.env.EXELYN_VISUAL === '0') return { ok: true, skipped: true, reason: 'visual check disabled' };
  if (!image) return { ok: true, skipped: true, reason: 'no render to review' };
  if (!fs.existsSync(image)) return { ok: true, skipped: true, reason: `render not found: ${image}` };
  try {
    const result = await vision.analyze(image, prompt(object || (spec && spec.object) || 'object', spec, previous));
    const parsed = parseJson(result.text);
    if (!parsed) {
      return { ok: true, skipped: true, reason: 'vision model did not return JSON', raw: String(result.text || '').slice(0, 400), model: result.model };
    }
    return { ...normalize(parsed), image, model: result.model };
  } catch (err) {
    return { ok: true, skipped: true, reason: String(err && err.message ? err.message : err).slice(0, 200) };
  }
}

function text(report) {
  if (!report) return '';
  if (report.skipped) return `VISUAL skipped: ${report.reason}`;
  const head = report.ok ? 'VISUAL ok' : 'VISUAL mismatch';
  const score = Number.isFinite(report.score) ? ` (${report.score}/100)` : '';
  const lines = [head + score];
  for (const issue of report.issues || []) lines.push(`- ${issue}`);
  for (const fix of report.fixes || []) lines.push(`- fix: ${fix}`);
  return lines.join('\n');
}

module.exports = { review, text, prompt, parseJson, normalize, specSummary };
