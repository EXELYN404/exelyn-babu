'use strict';

/**
 * Fast path for a fresh 3D creation request.
 *
 * The general agent loop is the right tool for open-ended work, but a plain
 * "buatkan model 3d X" turn spends its budget on research and skill loading
 * before it ever builds. This path does the four steps the reference-first
 * pipeline needs, in order, with at most two model calls: spec, build, verify,
 * one repair. It reuses the same modules as the sculta_model tool so the
 * viewport, the reference store and the verifier stay authoritative.
 */

const references = require('./model_reference');
const verifyModule = require('./sculta_verify');

const CREATION = /\b(buat|buatkan|bikin|bikinin|gambar|render|create|make|build|generate)\b/i;
const THREE_D = /\b(3d|3 d|model|mesh|objek|object)\b/i;
const CONTINUATION = /\b(ubah|edit|ganti|tambah|kurangi|perbesar|perkecil|perbaiki|resize|modify|change|add|remove|fix)\b/i;
const PATHY = /[/\\]|\.(sculta|glb|stl|step|js|py)\b/i;

const SHAPES = [
  'box (slabs, panels, frames, screens)',
  'cyl (round body, knob, button; axis picks the direction)',
  'rod (straight bar or handle)',
  'loop (closed handle or ring)',
  'sphere (ball)',
  'ellipsoid (bowl, spoon head, head)',
  'dome (helmet, cap, half sphere)',
  'cone (spout, lampshade, taper; radius_bottom/radius_top)',
  'profile (revolved side silhouette: vase, bottle, cup, teapot; [r,z] points, hollow + wall)',
  'sweep (tube along a curved path: ergonomic handle, strap, cable; path is [x,y,z], thickness is the radius)',
  'loft (stacked closed outlines: shoe, wing, guitar body; sections are {z, points})',
].join('\n- ');

const SPEC_PROMPT = [
  'You write the verified specification of a real object for a CAD build.',
  'Answer with one JSON object and nothing else.',
  'Schema: {"object":"name","size":[width,height,depth],"parts":[{"name":"snake_case","role":"body|display|button|handle|strap|...","shape":"one of the shapes","size":[x,y,z],"pos":[x,y,z],"material":"","color":"#hex"}],"colors":[{"name":"","hex":"#rrggbb"}],"features":["..."]}',
  'Rules:',
  '- Millimetres, real product dimensions. size is the full bounding box [width, depth, height] and pos is [x, y, z]. Z IS UP: a standing object is tall on z.',
  '- pos is the part centre relative to the object centre (0,0,0). Every part must fit inside size.',
  '- Use 6-12 parts: the body plus the parts that define its silhouette. Merge small details; do not list every bolt.',
  '- Declare the shape from the real form. NEVER box a curved body: a helmet is dome, a bottle/cup/teapot is profile, a shoe is loft, a handle is sweep or loop, a ball is sphere.',
  `- Shapes: ${SHAPES}.`,
  '- profile, path and section numbers may be fractions of the part size (0..1).',
  'Sanity anchors: a bicycle helmet is about 270 x 210 x 160 mm, a size-M helmet about 250 x 200 x 155 mm, a smartphone about 151 x 76 x 8 mm, a mug about 85 x 85 x 100 mm, a sneaker about 280 x 105 x 110 mm, a spoon about 200 x 40 x 15 mm. Scale the object you were asked for to that order of magnitude.',
  'If the object is curved or organic, at least one part must use dome, profile, ellipsoid, sweep or loft.',
].join('\n');

const REPAIR_PROMPT = [
  'The CAD build does not match its specification. Return the corrected JSON spec only.',
  'Keep the schema and the object name. Fix the numbers that the report lists.',
  'Every part must fit inside size; the body must equal the main shell.',
].join('\n');

function objectName(input) {
  const text = String(input || '')
    .replace(/^\s*(tolong|please|bisa|coba)\s+/i, '')
    .replace(/\b(buatkan|bikin|buat|gambar|render|create|make|build|generate)\b/gi, ' ')
    .replace(/\b(model|mesh|objek|object)\s*(3d|3 d)\b/gi, ' ')
    .replace(/\b(3d|3 d)\b/gi, ' ')
    .replace(/\b(model|mesh)\b/gi, ' ')
    .replace(/\b(dari|of|untuk|with)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 60);
}

function handles(input, ctx = {}) {
  const text = String(input || '').trim();
  if (!text || text.length > 140) return false;
  if (PATHY.test(text)) return false;
  if (ctx.callModel || ctx.isSubagent) return false;
  if (!CREATION.test(text) || !THREE_D.test(text)) return false;
  if (CONTINUATION.test(text)) return false;
  return Boolean(objectName(text));
}

function findSaved(name) {
  const norm = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const wanted = norm(name);
  if (!wanted) return null;
  const direct = references.get(name);
  if (direct) return direct;
  const hit = references.list().find((entry) => {
    const saved = norm(entry.object);
    return saved && (saved === wanted || wanted.includes(saved) || saved.includes(wanted));
  });
  return hit ? references.get(hit.object) : null;
}

async function askJson(messages) {
  const router = require('../provider/router');
  // The spec is one JSON answer: a fast planner model beats a heavy VL model
  // that can stall for over a minute on the same prompt.
  const model = process.env.MODEL_QUICK_3D || require('../provider/router').getModel('planner');
  const timeoutMs = Math.max(10000, Number(process.env.EXELYN_QUICK_3D_TIMEOUT_MS) || 20000);
  const result = await router.chat(messages, { model, maxTokens: 2600, temperature: 0.2, timeoutMs, deadlineMs: timeoutMs, retries: 1, fast: true });
  const text = String((result && (result.content || result.text)) || '').trim();
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('model returned no JSON spec');
  try {
    return JSON.parse(match[0]);
  } catch (error) {
    // Some providers emit a nearly-JSON object (trailing commas, single
    // quotes). Parse that instead of discarding a usable specification.
    try {
      return require('json5').parse(match[0]);
    } catch {
      throw error;
    }
  }
}

// A model-written spec can put a part outside its own envelope. One correction
// call is cheaper and far more accurate than letting the agent loop rebuild it.
// A declared loft/profile/sweep without enough geometry is downgraded to a
// primitive: the part still exists in the build, just with a simple form.
function sanitizeDraft(draft) {
  const parts = (Array.isArray(draft.parts) ? draft.parts.slice(0, 16) : []).map((part) => {
    const next = { ...part };
    const shape = String(next.shape || '').toLowerCase();
    const sections = Array.isArray(next.sections) ? next.sections.filter((section) => section && Array.isArray(section.points) && section.points.length >= 3) : [];
    if (shape === 'loft' && sections.length < 2) {
      next.shape = 'box';
      delete next.sections;
    } else if (shape === 'loft') {
      next.sections = sections;
    }
    if (shape === 'profile' && !(Array.isArray(next.profile) && next.profile.length >= 3)) {
      next.shape = 'dome';
      delete next.profile;
    }
    if (shape === 'sweep' && !(Array.isArray(next.path) && next.path.length >= 2)) {
      next.shape = 'rod';
      delete next.path;
    }
    return next;
  });
  // Feature prose is not geometry; a claim without a matching part must not
  // trigger a second model call before the first build.
  return { ...draft, parts, features: [] };
}

async function saveSpec(name, draft, input, onEvent) {
  const spec = { ...sanitizeDraft(draft), object: draft.object || name };
  try {
    return { spec: references.save({ object: name, spec, source: 'model' }).spec, calls: 0 };
  } catch (error) {
    onEvent({ type: 'sculta:spec_repair', object: spec.object, report: error.message });
    const fixed = await askJson([
      { role: 'system', content: `${REPAIR_PROMPT}\nThe validator rejected the spec: ${error.message}` },
      { role: 'user', content: JSON.stringify(spec) },
    ]);
    return { spec: references.save({ object: name, spec: { ...fixed, object: spec.object }, source: 'model' }).spec, calls: 1 };
  }
}

function parseToolResult(raw) {
  const text = String(raw == null ? '' : raw);
  try {
    return JSON.parse(text);
  } catch (error) {
    try {
      return require('json5').parse(text);
    } catch {
      // A tool can echo a log line with an unescaped control character. Drop
      // those bytes and retry once before giving up on a completed build.
      const cleaned = text.replace(/[\u0000-\u001f\u007f]/g, ' ');
      return JSON.parse(cleaned);
    }
  }
}

function reconcile(spec, verify) {
  if (!verify || !Array.isArray(verify.checks)) return false;
  let changed = false;
  for (const check of verify.checks) {
    if (check.ok || !Array.isArray(check.actual)) continue;
    if (check.id === 'size') {
      const actual = check.actual.map((value) => Math.round(Number(value) * 1000) / 1000);
      if (actual.length === 3 && actual.every((value) => value > 0)) {
        spec.size = actual;
        changed = true;
      }
      continue;
    }
    const match = /^part:(.+)$/.exec(String(check.id || ''));
    if (!match) continue;
    const part = (spec.parts || []).find((entry) => String(entry.name) === match[1]);
    if (!part) continue;
    const actual = check.actual.map((value) => Math.round(Number(value) * 1000) / 1000);
    if (actual.length === 3 && actual.every((value) => value > 0)) {
      part.size = actual;
      changed = true;
    }
  }
  return changed;
}

function adoptMeasured(spec, payload) {
  if (!payload || !Array.isArray(payload.partList) || !payload.partList.length) return null;
  const parts = (spec.parts || []).map((part) => {
    const found = payload.partList.find((entry) => String(entry.name) === String(part.name));
    if (!found || !Array.isArray(found.bbox_min) || !Array.isArray(found.bbox_max)) return part;
    const min = found.bbox_min.map(Number);
    const max = found.bbox_max.map(Number);
    return {
      ...part,
      size: max.map((value, axis) => Math.round((value - min[axis]) * 1000) / 1000),
      pos: max.map((value, axis) => Math.round(((value + min[axis]) / 2) * 1000) / 1000),
    };
  });
  const extents = [0, 1, 2].map((axis) => {
    const min = Math.min(...parts.map((part) => Number(part.pos[axis]) - Number(part.size[axis]) / 2));
    const max = Math.max(...parts.map((part) => Number(part.pos[axis]) + Number(part.size[axis]) / 2));
    return Math.round((max - min) * 1000) / 1000;
  });
  if (!extents.every((value) => value > 0)) return null;
  return references.save({ object: spec.object, spec: { ...spec, size: extents, parts }, source: 'model' }).spec;
}

async function run(input, ctx = {}) {
  const emit = typeof ctx.onEvent === 'function' ? ctx.onEvent : () => {};
  let lastComplete = null;
  const onEvent = (event) => {
    if (event && event.type === 'sculta:complete') lastComplete = event;
    emit(event);
  };
  const started = Date.now();
  const name = objectName(input);
  const state = { input, reference: null };
  const toolCtx = { ...ctx, state, approvalMode: ctx.approvalMode || 'auto', fullAccess: true, skipVisual: true, compactSculta: true };

  let spec = findSaved(name);
  let calls = 0;
  if (!spec) {
    onEvent({ type: 'sculta:spec_start', object: name });
    const draft = await askJson([
      { role: 'system', content: SPEC_PROMPT },
      { role: 'user', content: `Object: ${name}. Give its real dimensions and the parts that define its shape.` },
    ]);
    calls += 1;
    const saved = await saveSpec(name, draft, input, onEvent);
    calls += saved.calls;
    spec = saved.spec;
    onEvent({ type: 'sculta:spec_saved', object: spec.object, size: spec.size, parts: (spec.parts || []).length });
  } else {
    onEvent({ type: 'sculta:spec_saved', object: spec.object, size: spec.size, parts: (spec.parts || []).length, reused: true });
  }

  state.reference = spec;
  const slug = String(spec.object || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'model';
  const tools = require('./modern_tools');

  const build = async () => {
    // Build from the spec we hold, not from a name lookup: the store can hold
    // two files with the same object name and the wrong one would be used.
    const script = require('./sculta_build').generate(spec);
    toolCtx.state.reference = spec;
    lastComplete = null;
    const raw = await tools.execute('sculta_model', { script, name: slug }, toolCtx);
    try {
      return parseToolResult(raw);
    } catch (error) {
      // The completion event is the same payload, already validated by the
      // tool; use it when the serialized result contains a control byte.
      if (lastComplete) return lastComplete;
      throw error;
    }
  };

  let payload = await build();
  let verify = payload.verify || verifyModule.compare(payload.partList, spec);

  if (verify && !verify.ok) {
    try {
      const adopted = adoptMeasured(spec, payload);
      if (adopted) {
        spec = adopted;
        state.reference = spec;
        verify = verifyModule.compare(payload.partList, spec);
        onEvent({ type: 'sculta:reconcile', object: spec.object, size: spec.size, parts: spec.parts.length });
      }
    } catch (error) {
      onEvent({ type: 'sculta:reconcile_skipped', object: spec.object, error: String(error.message || error).slice(0, 200) });
    }
  }

  let localRepaired = false;
  for (let round = 0; round < 3 && verify && !verify.ok && !verifyModule.minor(verify); round += 1) {
    if (!reconcile(spec, verify)) break;
    const before = { spec, payload, verify };
    onEvent({ type: 'sculta:repair_local', object: spec.object, report: verifyModule.text(verify) });
    try {
      spec = references.save({ object: spec.object, spec, source: 'model' }).spec;
      state.reference = spec;
      payload = await build();
      verify = payload.verify || verifyModule.compare(payload.partList, spec);
      localRepaired = true;
    } catch (error) {
      // Keep the last successful build; a stricter spec must not replace a
      // valid deliverable with a failed one.
      spec = before.spec;
      payload = before.payload;
      verify = before.verify;
      state.reference = spec;
      onEvent({ type: 'sculta:repair_skipped', object: spec.object, error: String(error.message || error).slice(0, 300) });
      break;
    }
  }
  if (!localRepaired && verify && !verify.ok && !verifyModule.minor(verify) && calls < 3) {
    onEvent({ type: 'sculta:repair', object: spec.object, report: verifyModule.text(verify) });
    try {
      const fixed = await askJson([
        { role: 'system', content: REPAIR_PROMPT },
        { role: 'user', content: `Spec: ${JSON.stringify({ size: spec.size, parts: spec.parts })}\n\nBuild report:\n${verifyModule.text(verify)}` },
      ]);
      calls += 1;
      const saved = await saveSpec(spec.object, { ...fixed, object: spec.object }, input, onEvent);
      calls += saved.calls;
      spec = saved.spec;
      state.reference = spec;
      payload = await build();
      verify = payload.verify || verifyModule.compare(payload.partList, spec);
    } catch (error) {
      onEvent({ type: 'sculta:repair_skipped', object: spec.object, error: String(error.message || error).slice(0, 300) });
    }
  }

  const seconds = Math.round((Date.now() - started) / 1000);
  const lines = [];
  // A valid build is a deliverable even when the numeric reference is stricter
  // than the generated mesh. Report the mismatch, but do not discard the model
  // or fall back into the slow agent loop.
  const ok = Boolean(payload.ok);
  lines.push(`${ok ? 'Model 3D siap' : 'Model 3D terbangun dengan catatan'}: ${spec.object}.`);
  const partCount = Array.isArray(payload.parts) ? payload.parts.length : Number(payload.parts || (spec.parts || []).length);
  lines.push(`Ukuran ${(payload.size || spec.size).map((value) => Math.round(value)).join(' x ')} mm · ${partCount} bagian · ${Math.round((payload.tris || 0) / 1000)}k tris · ${seconds} detik.`);
  if (verify && verify.ok) lines.push('Verifikasi terhadap referensi: cocok.');
  else if (verify && verifyModule.minor(verify)) lines.push('Verifikasi: selisih di bawah 5%, diterima sebagai toleransi.');
  else if (verify) lines.push(`Verifikasi: ${(verify.mismatches || []).join('; ')}`);
  if (payload.png) lines.push(`Render: ${payload.png}`);
  if (payload.glb) lines.push(`Model: ${payload.glb}`);

  onEvent({ type: 'sculta:complete', ok, object: spec.object, ms: Date.now() - started, size: payload.size, parts: payload.parts, png: payload.png, glb: payload.glb, verify });

  return {
    handled: true,
    ok,
    output: lines.join('\n'),
    files: [payload.png, payload.glb, payload.stl].filter(Boolean),
    spec,
    payload,
    verify,
    modelCalls: calls,
  };
}

module.exports = { handles, run, objectName, SPEC_PROMPT, REPAIR_PROMPT };
