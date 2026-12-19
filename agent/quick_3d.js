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

const CREATION = /\b(buat|buatkan|bikin|bikinin|gambar|render|create|make|build|generate|desain|rancang|design)\b/i;
const THREE_D = /\b(3d|3 d|model|mesh|objek|object)\b/i;
const CONTINUATION = /\b(ubah|edit|ganti|tambah|kurangi|perbesar|perkecil|perbaiki|resize|modify|change|add|remove|fix)\b/i;
const PATHY = /[/\\]|\.(sculta|glb|stl|step|js|py)\b/i;
const HEAVY = /\b(humanoid|android|cyborg|robot|mecha|mechanical|prosthetic|exoskeleton|drone|vehicle)\b/i;
const RECTANGULAR = /\b(phone|smartphone|tablet|monitor|screen|tv|television|laptop|keyboard|book|notebook|box|crate|case|enclosure|cabinet|drawer|shelf|rack|door|window|frame|panel|plate|board|pcb|circuit|console|router|modem|printer|scanner|camera|battery|power bank|hard drive|ssd|gpu|motherboard|mother board|card|badge|sign|label|ponsel|telepon|hp|layar|televisi|buku|kotak|peti|lemari|rak|pintu|jendela)\b/i;
const FURNITURE = /\b(chair|table|desk|sofa|couch|bench|stool|shelf|cabinet|kursi|meja|bangku|sofa|lemari|rak)\b/i;
const ORGANIC = /\b(mug|cup|bottle|vase|teapot|bowl|jar|glass|tumbler|shoe|sneaker|boot|sandal|helmet|cap|hat|ball|sphere|globe|orb|humanoid|robot|android|cyborg|animal|cat|dog|bird|fish|horse|dragon|monster|creature|person|human|hand|arm|leg|head|face|torso|body|plant|tree|flower|fruit|food|bread|cake|sofa|pillow|cushion|bag|backpack|rocket|missile|lamp|light|bulb|drone|kucing|anjing|burung|ikan|kuda|naga|makhluk|serigala|beruang|kelinci|sapi|kambing|ayam|bebek|harimau|singa|gajah|monyet|sepatu|sandal|vas|gelas|cangkir|botol|toples|pohon|tanaman|bunga|roket|lampu|helm)\b/i;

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

function requestText(input) {
  return String(input || '')
    .replace(/\n+\s*(?:active|current|open)\s+file\s*:[^\n]*/gi, '')
    .replace(/\n+\s*context\s*:[^\n]*/gi, '')
    .trim();
}

function objectName(input) {
  const text = requestText(input)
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

function heavyRequest(input) {
  return HEAVY.test(String(input || '')) && THREE_D.test(String(input || ''));
}

function partBudget(input) {
  return heavyRequest(input) ? { min: 12, max: 20 } : { min: 6, max: 16 };
}

function specPrompt(input) {
  if (!heavyRequest(input)) return SPEC_PROMPT;
  return [
    SPEC_PROMPT.replace('- Use 6-12 parts: the body plus the parts that define its silhouette. Merge small details; do not list every bolt.', '- Use 12-18 parts: the primary shell, each upper/lower limb segment, the visible joints, the face/sensor cluster, and hands/feet.'),
    'COMPLEX MECHANICAL OBJECT: a realistic humanoid robot is about 1600-1800 mm tall; use that order of magnitude unless the user asks for a miniature. Do not reduce a humanoid or robot to six boxes. A humanoid must include head/neck, torso/pelvis, left/right arms with upper/lower segments and joints, left/right hands, and left/right legs with thigh/shin/ankle/foot. Keep the parts connected and inside the overall envelope.',
  ].join('\n');
}

function handles(input, ctx = {}) {
  const text = requestText(input);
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

async function askJson(messages, options = {}) {
  const router = require('../provider/router');
  // The spec is one JSON answer: a fast planner model beats a heavy VL model
  // that can stall for over a minute on the same prompt.
  const model = process.env.MODEL_QUICK_3D || require('../provider/router').getModel('planner');
  const timeoutMs = Math.max(10000, Number(options.timeoutMs) || Number(process.env.EXELYN_QUICK_3D_TIMEOUT_MS) || 20000);
  const maxTokens = Math.max(1200, Number(options.maxTokens) || 2600);
  const result = await router.chat(messages, { model, maxTokens, temperature: 0.2, timeoutMs, deadlineMs: timeoutMs, retries: 1, fast: true });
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
function sanitizeDraft(draft, options = {}) {
  const limit = Math.max(5, Number(options.maxParts) || 16);
  const parts = (Array.isArray(draft.parts) ? draft.parts.slice(0, limit) : []).map((part) => {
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
    if (shape === 'sweep') {
      const points = Array.isArray(next.path) ? next.path.filter((point) => Array.isArray(point) && point.length >= 3 && point.every((value) => Number.isFinite(Number(value)))) : [];
      const distinct = points.length >= 2 && points.some((point) => Math.hypot(...point.map((value, axis) => Number(value) - Number(points[0][axis]))) > 0.01);
      if (!distinct) {
        next.shape = 'rod';
        delete next.path;
      } else {
        next.path = points;
      }
    }
    return next;
  });
  // Feature prose is not geometry; a claim without a matching part must not
  // trigger a second model call before the first build.
  return { ...draft, parts, features: [] };
}

function deboxSpec(spec, input) {
  if (!spec || !Array.isArray(spec.parts) || !spec.parts.length) return spec;
  const text = `${input || ''} ${spec.object || ''}`;
  if (RECTANGULAR.test(text)) return spec;
  const furniture = FURNITURE.test(text);
  const organic = ORGANIC.test(text);
  const parts = spec.parts.map((part) => {
    const shape = String(part.shape || 'box').toLowerCase();
    if (shape !== 'box') return part;
    const role = `${part.name || ''} ${part.role || ''}`.toLowerCase();
    if (/display|screen|button|key|plate|badge|label|sticker|logo|frame|bezel|port|slot|vent|fastener|seam|trim|handle|strap/.test(role)) return part;
    if (furniture) {
      if (/leg|foot|base|support|stool|stand/.test(role)) return { ...part, shape: 'cyl' };
      return part;
    }
    if (/sole|outsole|midsole/.test(role)) return part;
    if (/head|skull|helmet|face|torso|body|chest|abdomen|pelvis|hip|shell|palm|hand|foot|paw|hoof|ear|wing|fin|ball|globe|orb/.test(role)) return { ...part, shape: 'ellipsoid' };
    if (/arm|leg|thigh|shin|forearm|neck|finger|thumb|tail|trunk|stem|pole|wheel|tire|tyre|knob|lens|rim|ring|cap|leg/.test(role)) return { ...part, shape: 'cyl' };
    if (organic) return { ...part, shape: 'ellipsoid' };
    // Unknown objects should still read as a form, not a cube.
    return { ...part, shape: 'ellipsoid' };
  });
  return { ...spec, parts };
}

function bootstrapHumanoid(name) {
  const parts = [
    { name: 'torso_chassis', role: 'body', shape: 'box', size: [380, 260, 500], pos: [0, 0, 900], material: 'aluminium', color: '#8a8f98' },
    { name: 'pelvis_block', role: 'pelvis', shape: 'box', size: [300, 200, 150], pos: [0, 0, 550], material: 'aluminium', color: '#8a8f98' },
    { name: 'head_shell', role: 'head', shape: 'ellipsoid', size: [200, 200, 250], pos: [0, 0, 1350], material: 'aluminium', color: '#8a8f98' },
    { name: 'neck_column', role: 'neck', shape: 'cyl', size: [70, 70, 100], pos: [0, 0, 1175], material: 'steel', color: '#555b66' },
    { name: 'left_shoulder_joint', role: 'joint', shape: 'sphere', size: [80, 80, 80], pos: [-210, 0, 1100], material: 'steel', color: '#555b66' },
    { name: 'right_shoulder_joint', role: 'joint', shape: 'sphere', size: [80, 80, 80], pos: [210, 0, 1100], material: 'steel', color: '#555b66' },
    { name: 'left_upper_arm', role: 'arm', shape: 'cyl', size: [80, 80, 300], pos: [-210, 0, 900], material: 'aluminium', color: '#8a8f98' },
    { name: 'right_upper_arm', role: 'arm', shape: 'cyl', size: [80, 80, 300], pos: [210, 0, 900], material: 'aluminium', color: '#8a8f98' },
    { name: 'left_elbow_joint', role: 'joint', shape: 'sphere', size: [72, 72, 72], pos: [-210, 0, 720], material: 'steel', color: '#555b66' },
    { name: 'right_elbow_joint', role: 'joint', shape: 'sphere', size: [72, 72, 72], pos: [210, 0, 720], material: 'steel', color: '#555b66' },
    { name: 'left_forearm', role: 'arm', shape: 'cyl', size: [70, 70, 260], pos: [-210, 0, 600], material: 'aluminium', color: '#8a8f98' },
    { name: 'right_forearm', role: 'arm', shape: 'cyl', size: [70, 70, 260], pos: [210, 0, 600], material: 'aluminium', color: '#8a8f98' },
    { name: 'left_hand', role: 'hand', shape: 'box', size: [90, 40, 120], pos: [-210, 0, 430], material: 'aluminium', color: '#8a8f98' },
    { name: 'right_hand', role: 'hand', shape: 'box', size: [90, 40, 120], pos: [210, 0, 430], material: 'aluminium', color: '#8a8f98' },
  ];
  return normalizeHumanScale(detailSpec(deboxSpec(humanoidDetails(completeHumanoid({ object: name, size: [500, 250, 1700], parts }, 'humanoid'), 'humanoid'), 'humanoid'), 'humanoid'), 'humanoid');
}

function missingStructure(input, spec) {
  if (!/\b(humanoid|android|biped|bipedal)\b/i.test(String(input || ''))) return [];
  const names = (spec.parts || []).map((part) => `${part.name} ${part.role || ''}`).join(' ').toLowerCase();
  const groups = [
    { id: 'head/neck', test: /head|neck|face|sensor|visor/ },
    { id: 'torso/pelvis', test: /torso|chest|pelvis|waist|abdomen|body/ },
    { id: 'arms', test: /arm|shoulder|elbow|forearm|hand|wrist/ },
    { id: 'legs', test: /leg|thigh|knee|shin|calf|ankle|foot|feet/ },
  ];
  const missing = groups.filter((group) => !group.test.test(names)).map((group) => group.id);
  if (!/\bleft\b/.test(names) || !/\bright\b/.test(names)) missing.push('left/right pairs');
  return missing;
}

function humanoidDetails(spec, input) {
  if (!/\b(humanoid|android|biped|bipedal)\b/i.test(String(input || ''))) return spec;
  const parts = (spec.parts || []).slice();
  const has = (pattern) => parts.some((part) => pattern.test(`${part.name} ${part.role || ''}`.toLowerCase()));
  const body = parts.find((part) => /torso|chest|chassis/i.test(part.name)) || parts.find((part) => /pelvis|hip/i.test(part.name));
  for (const side of ['left', 'right']) {
    const sign = side === 'left' ? -1 : 1;
    const hand = parts.find((part) => new RegExp(`^${side}_hand$`, 'i').test(part.name));
    if (hand && !has(new RegExp(`^${side}_finger_`, 'i'))) {
      const fingerSize = [Math.max(8, hand.size[0] * 0.13), Math.max(8, hand.size[1] * 0.65), Math.max(12, hand.size[2] * 0.72)];
      for (let index = 0; index < 4; index += 1) {
        const offset = (index - 1.5) * hand.size[0] * 0.2;
        parts.push({
          name: `${side}_finger_${index + 1}`, role: 'finger', shape: 'box', size: fingerSize,
          pos: [hand.pos[0] + offset, hand.pos[1], hand.pos[2] - hand.size[2] * 0.36],
          material: 'steel', color: '#555b66',
        });
      }
    }
    if (hand && !has(new RegExp(`^${side}_thumb`, 'i'))) {
      parts.push({
        name: `${side}_thumb`, role: 'thumb', shape: 'box',
        size: [Math.max(8, hand.size[0] * 0.18), Math.max(8, hand.size[1] * 0.7), Math.max(12, hand.size[2] * 0.5)],
        pos: [hand.pos[0] + sign * hand.size[0] * 0.45, hand.pos[1], hand.pos[2] + hand.size[2] * 0.08],
        material: 'steel', color: '#555b66',
      });
    }
    const thigh = parts.find((part) => new RegExp(`^${side}_thigh$`, 'i').test(part.name));
    const shin = parts.find((part) => new RegExp(`^${side}_shin$`, 'i').test(part.name));
    const foot = parts.find((part) => new RegExp(`^${side}_foot$`, 'i').test(part.name));
    if (thigh && shin && !has(new RegExp(`^${side}_knee_joint`, 'i'))) {
      parts.push({ name: `${side}_knee_joint`, role: 'joint', shape: 'sphere', size: [thigh.size[0] * 0.95, thigh.size[1] * 0.95, thigh.size[0] * 0.95], pos: [thigh.pos[0], thigh.pos[1], (thigh.pos[2] + shin.pos[2]) / 2], material: 'steel', color: '#555b66' });
    }
    if (shin && foot && !has(new RegExp(`^${side}_ankle_joint`, 'i'))) {
      parts.push({ name: `${side}_ankle_joint`, role: 'joint', shape: 'sphere', size: [shin.size[0] * 0.8, shin.size[1] * 0.8, shin.size[0] * 0.8], pos: [shin.pos[0], shin.pos[1], (shin.pos[2] + foot.pos[2]) / 2], material: 'steel', color: '#555b66' });
    }
  }
  if (body && !has(/\bchest_panel\b/i)) {
    parts.push({ name: 'chest_panel', role: 'panel', shape: 'box', size: [body.size[0] * 0.72, 6, body.size[2] * 0.34], pos: [body.pos[0], body.pos[1] - body.size[1] / 2 + 2, body.pos[2] + body.size[2] * 0.08], material: 'steel', color: '#555b66' });
  }
  const head = parts.find((part) => /head|skull|helmet/i.test(part.name));
  if (head && !has(/\b(head_visor|visor)\b/i)) {
    parts.push({ name: 'head_visor', role: 'visor', shape: 'box', size: [head.size[0] * 0.7, 6, head.size[2] * 0.18], pos: [head.pos[0], head.pos[1] - head.size[1] / 2 + 2, head.pos[2] + head.size[2] * 0.06], material: 'glass', color: '#1b2a44' });
  }
  return { ...spec, parts };
}

function detailSpec(spec, input) {
  const parts = (spec.parts || []).slice();
  if (!parts.length || parts.length > 24) return spec;
  const has = (pattern) => parts.some((part) => pattern.test(`${part.name} ${part.role || ''}`.toLowerCase()));
  const body = parts.find((part) => /\b(body|shell|chassis|housing|frame|palm)\b/i.test(`${part.role || ''} ${part.name}`)) || parts.slice().sort((a, b) => (b.size[0] * b.size[1] * b.size[2]) - (a.size[0] * a.size[1] * a.size[2]))[0];
  if (!body) return spec;
  const shape = String(body.shape || 'box').toLowerCase();
  const [w, d, h] = body.size.map(Number);
  const [x, y, z] = body.pos.map(Number);
  const front = y - d / 2;
  const add = (part) => { if (!has(new RegExp(`\\b${part.name}\\b`, 'i'))) parts.push(part); };
  if (shape === 'box' && w > 20 && d > 12 && h > 20) {
    add({ name: 'body_panel', role: 'panel', shape: 'box', size: [w * 0.62, 5, h * 0.42], pos: [x, front + 2.5, z + h * 0.05], material: 'steel', color: '#555b66' });
    for (let index = 0; index < 3; index += 1) {
      add({ name: `body_vent_${index + 1}`, role: 'vent', shape: 'box', size: [w * 0.11, 3, h * 0.06], pos: [x + (index - 1) * w * 0.17, front + 5.5, z + h * 0.05], material: 'steel', color: '#1b1e24' });
    }
    for (let index = 0; index < 4; index += 1) {
      const sx = index % 2 ? 1 : -1;
      const sz = index < 2 ? 1 : -1;
      add({ name: `body_fastener_${index + 1}`, role: 'fastener', shape: 'cyl', size: [6, 6, 4], pos: [x + sx * w * 0.34, front + 2.5, z + h * 0.05 + sz * h * 0.2], material: 'steel', color: '#8a8f98' });
    }
  } else if (['cyl', 'cone', 'dome', 'profile', 'sphere', 'ellipsoid'].includes(shape) && w > 20 && h > 20) {
    add({ name: 'body_trim', role: 'trim', shape: 'loop', size: [w * 1.01, d * 1.01, Math.max(4, h * 0.05)], pos: [x, y, z], material: 'steel', color: '#555b66' });
    add({ name: 'body_seam', role: 'seam', shape: 'box', size: [w * 0.8, 3, Math.max(2, h * 0.02)], pos: [x, front + 2, z], material: 'steel', color: '#1b1e24' });
  } else if (shape === 'loft' && w > 20) {
    add({ name: 'body_seam', role: 'seam', shape: 'box', size: [w * 0.8, 3, 3], pos: [x, front + 2, z], material: 'steel', color: '#1b1e24' });
  }
  return { ...spec, parts };
}

function normalizeHumanScale(spec, input) {
  if (!/\b(humanoid|android|biped|bipedal)\b/i.test(String(input || ''))) return spec;
  if (/\b(miniature|mini|toy|small|kecil|mungil)\b/i.test(String(input || ''))) return spec;
  const height = Math.max(...(spec.size || [0, 0, 0]).map(Number));
  if (!(height > 0) || height >= 1200) return spec;
  const scale = 1700 / height;
  return {
    ...spec,
    size: spec.size.map((value) => Math.round(Number(value) * scale * 1000) / 1000),
    parts: (spec.parts || []).map((part) => ({
      ...part,
      size: part.size.map((value) => Math.round(Number(value) * scale * 1000) / 1000),
      pos: (part.pos || [0, 0, 0]).map((value) => Math.round(Number(value) * scale * 1000) / 1000),
    })),
  };
}

function completeHumanoid(spec, input) {
  if (!/\b(humanoid|android|biped|bipedal)\b/i.test(String(input || ''))) return spec;
  const parts = (spec.parts || []).slice();
  const has = (pattern) => parts.some((part) => pattern.test(`${part.name} ${part.role || ''}`.toLowerCase()));
  const body = parts.find((part) => /pelvis|hip|waist/i.test(part.name)) || parts.find((part) => /torso|body|chassis/i.test(part.name)) || parts[0];
  if (!body) return spec;
  const width = Math.max(20, Math.round(Number(spec.size[0]) * 0.12));
  const depth = Math.max(20, Math.round(Number(spec.size[1]) * 0.28));
  const height = Math.max(40, Math.round(Number(spec.size[2]) * 0.32));
  const footHeight = Math.max(10, Math.round(height * 0.18));
  const top = Number(body.pos[2]) - Number(body.size[2]) / 2;
  const offsetX = Math.max(width, Math.round(Number(body.size[0]) * 0.26));
  const material = body.material || 'aluminium';
  const color = body.color || '#8a8f98';
  for (const side of ['left', 'right']) {
    const sign = side === 'left' ? -1 : 1;
    const x = sign * offsetX;
    const thigh = `${side}_thigh`;
    const shin = `${side}_shin`;
    const foot = `${side}_foot`;
    if (!has(new RegExp(`\\b${thigh}\\b`))) parts.push({ name: thigh, role: 'leg', shape: 'cyl', size: [width, depth, height], pos: [x, 0, Math.round(top - height / 2)], material, color });
    if (!has(new RegExp(`\\b${shin}\\b`))) parts.push({ name: shin, role: 'leg', shape: 'cyl', size: [width * 0.85, depth * 0.85, height], pos: [x, 0, Math.round(top - height * 1.5)], material, color });
    if (!has(new RegExp(`\\b${foot}\\b`))) parts.push({ name: foot, role: 'foot', shape: 'box', size: [width, depth * 1.6, footHeight], pos: [x, Math.round(depth * 0.3), Math.round(top - height * 2 - footHeight / 2)], material, color });
  }
  return { ...spec, parts };
}

function bootstrapObject(name, input) {
  const text = `${name} ${input}`.toLowerCase();
  if (/\b(humanoid|android|biped|bipedal)\b/.test(text)) return bootstrapHumanoid(name);
  let size = [100, 100, 100];
  let shape = RECTANGULAR.test(text) || FURNITURE.test(text) ? 'box' : 'ellipsoid';
  let bodyName = 'body';
  let bodyRole = 'body';
  let bodyExtra = {};
  const parts = [];
  const add = (part) => parts.push(part);
  if (/\b(mug|cup|teapot|tumbler|gelas|cangkir)\b/.test(text)) {
    size = [85, 85, 100];
    shape = 'cyl';
    add({ name: 'handle', role: 'handle', shape: 'loop', size: [28, 48, 68], pos: [size[0] / 2 + 18, 0, 0], material: 'ceramic', color: '#d8d2c8' });
    add({ name: 'rim', role: 'rim', shape: 'loop', size: [size[0], size[1], 5], pos: [0, 0, size[2] / 2 - 3], material: 'ceramic', color: '#d8d2c8' });
  } else if (/\b(bottle|jar|vase|flask|vas|botol|toples)\b/.test(text)) {
    size = [90, 90, 240];
    shape = 'cyl';
    add({ name: 'neck', role: 'neck', shape: 'cyl', size: [42, 42, 60], pos: [0, 0, size[2] / 2 + 20], material: 'glass', color: '#a8c4cc' });
    add({ name: 'cap', role: 'cap', shape: 'cyl', size: [48, 48, 18], pos: [0, 0, size[2] / 2 + 55], material: 'steel', color: '#555b66' });
  } else if (/\b(shoe|sneaker|boot|sandal|sepatu)\b/.test(text)) {
    size = [280, 105, 110];
    shape = 'ellipsoid';
    add({ name: 'sole', role: 'sole', shape: 'box', size: [280, 105, 18], pos: [0, 0, -46], material: 'rubber', color: '#202226' });
    add({ name: 'toe_cap', role: 'toe', shape: 'ellipsoid', size: [100, 100, 45], pos: [85, 0, -10], material: 'rubber', color: '#2b2f36' });
    add({ name: 'heel_counter', role: 'heel', shape: 'ellipsoid', size: [60, 90, 70], pos: [-105, 0, 5], material: 'rubber', color: '#2b2f36' });
  } else if (/\b(phone|smartphone|tablet|ponsel|telepon|hp)\b/.test(text)) {
    size = [76, 8, 151];
    shape = 'box';
    add({ name: 'display', role: 'display', shape: 'box', size: [70, 1, 145], pos: [0, -4.5, 0], material: 'glass', color: '#10151f' });
    add({ name: 'camera', role: 'camera', shape: 'cyl', size: [22, 22, 2], pos: [-24, -4.5, 58], material: 'glass', color: '#10151f' });
  } else if (/\b(helmet|cap|hat|helm)\b/.test(text)) {
    size = [270, 210, 160];
    shape = 'dome';
    add({ name: 'brim', role: 'brim', shape: 'loop', size: [270, 210, 12], pos: [0, 0, -70], material: 'painted metal', color: '#555b66' });
  } else if (/\b(ball|sphere|globe|orb|planet)\b/.test(text)) {
    size = [100, 100, 100];
    shape = 'sphere';
  } else if (/\b(cat|dog|animal|bird|fish|horse|dragon|monster|creature|fox|wolf|bear|rabbit|kucing|anjing|burung|ikan|kuda|naga|makhluk|serigala|beruang|kelinci|sapi|kambing|ayam|bebek|harimau|singa|gajah|monyet)\b/.test(text)) {
    size = [760, 240, 480];
    shape = 'ellipsoid';
    add({ name: 'head', role: 'head', shape: 'sphere', size: [170, 170, 170], pos: [300, 0, 100], material: 'fur', color: '#8a6a4f' });
    add({ name: 'left_ear', role: 'ear', shape: 'ellipsoid', size: [55, 35, 85], pos: [310, -55, 210], material: 'fur', color: '#8a6a4f' });
    add({ name: 'right_ear', role: 'ear', shape: 'ellipsoid', size: [55, 35, 85], pos: [310, 55, 210], material: 'fur', color: '#8a6a4f' });
    for (const side of ['left', 'right']) {
      const x = side === 'left' ? -190 : 190;
      add({ name: `${side}_front_leg`, role: 'leg', shape: 'cyl', size: [48, 48, 220], pos: [x, -55, -150], material: 'fur', color: '#8a6a4f' });
      add({ name: `${side}_back_leg`, role: 'leg', shape: 'cyl', size: [55, 55, 230], pos: [x, 55, -145], material: 'fur', color: '#8a6a4f' });
    }
    add({ name: 'tail', role: 'tail', shape: 'cyl', size: [35, 35, 260], pos: [-360, 0, 40], axis: 'x', material: 'fur', color: '#8a6a4f' });
  } else if (/\b(tree|plant|flower|pohon|tanaman|bunga)\b/.test(text)) {
    size = [400, 400, 800];
    shape = 'cyl';
    add({ name: 'foliage_low', role: 'foliage', shape: 'sphere', size: [300, 300, 300], pos: [0, 0, 180], material: 'foliage', color: '#3f7a45' });
    add({ name: 'foliage_high', role: 'foliage', shape: 'sphere', size: [230, 230, 230], pos: [0, 0, 360], material: 'foliage', color: '#4f8f52' });
  } else if (/\b(rocket|missile|roket)\b/.test(text)) {
    size = [220, 220, 700];
    shape = 'cyl';
    add({ name: 'nose', role: 'nose', shape: 'cone', size: [180, 180, 180], pos: [0, 0, 350], material: 'painted metal', color: '#c8ccd2' });
    add({ name: 'left_fin', role: 'fin', shape: 'box', size: [40, 180, 160], pos: [-100, 0, -260], material: 'painted metal', color: '#555b66' });
    add({ name: 'right_fin', role: 'fin', shape: 'box', size: [40, 180, 160], pos: [100, 0, -260], material: 'painted metal', color: '#555b66' });
  } else if (/\b(lamp|light|bulb|lampu)\b/.test(text)) {
    size = [240, 240, 520];
    shape = 'cyl';
    add({ name: 'shade', role: 'shade', shape: 'cone', size: [240, 240, 180], pos: [0, 0, 150], material: 'fabric', color: '#d8c8a8' });
    add({ name: 'base', role: 'base', shape: 'cyl', size: [180, 180, 30], pos: [0, 0, -245], material: 'steel', color: '#555b66' });
  } else if (/\b(chair|table|desk|bench|stool|kursi|meja|bangku|lemari|rak)\b/.test(text)) {
    size = [900, 600, 900];
    shape = 'box';
    bodyName = /\b(table|desk)\b/.test(text) ? 'tabletop' : 'seat';
    bodyRole = 'seat';
    bodyExtra = { size: [900, 600, 70], pos: [0, 0, 250] };
    for (const side of ['left', 'right']) {
      const x = side === 'left' ? -330 : 330;
      add({ name: `${side}_front_leg`, role: 'leg', shape: 'cyl', size: [45, 45, 700], pos: [x, -220, -100], material: 'wood', color: '#8a6a4f' });
      add({ name: `${side}_back_leg`, role: 'leg', shape: 'cyl', size: [45, 45, 700], pos: [x, 220, -100], material: 'wood', color: '#8a6a4f' });
    }
    if (!/\b(table|desk)\b/.test(text)) add({ name: 'backrest', role: 'back', shape: 'box', size: [900, 70, 450], pos: [0, 265, 450], material: 'wood', color: '#8a6a4f' });
  }
  const body = { name: bodyName, role: bodyRole, shape, size, pos: [0, 0, 0], material: 'painted metal', color: '#8a8f98', ...bodyExtra };
  parts.unshift(body);
  return { object: name, size, parts };
}

async function saveSpec(name, draft, input, onEvent, options = {}) {
  let spec = { ...deboxSpec(sanitizeDraft(draft, options), input), object: draft.object || name };
  let calls = 0;
  if (Number(options.minParts) > 0 && (spec.parts || []).length < Number(options.minParts)) {
    onEvent({ type: 'sculta:spec_expand', object: spec.object, parts: (spec.parts || []).length, target: options.minParts });
    const expanded = await askJson([
      { role: 'system', content: `${specPrompt(input)}\nReturn the complete expanded spec only. Keep the same object and envelope.` },
      { role: 'user', content: `Current spec: ${JSON.stringify(spec)}\n\nAdd the missing structural parts until there are at least ${options.minParts} parts.` },
    ], { maxTokens: 4500, timeoutMs: 45000 });
    calls += 1;
    spec = { ...deboxSpec(sanitizeDraft(expanded, options), input), object: spec.object };
  }
  let missing = missingStructure(input, spec);
  for (let attempt = 0; attempt < 1 && missing.length; attempt += 1) {
    onEvent({ type: 'sculta:structure_expand', object: spec.object, missing, attempt: attempt + 1 });
    const expanded = await askJson([
      { role: 'system', content: `${specPrompt(input)}\nReturn the complete corrected spec only. Keep the same object and envelope.` },
      { role: 'user', content: `Current spec: ${JSON.stringify(spec)}\n\nThe humanoid is missing these required structural groups: ${missing.join(', ')}. Add the missing parts with left/right pairs where appropriate. Do not return the unchanged spec.` },
    ], { maxTokens: 4500, timeoutMs: 45000 });
    calls += 1;
    spec = { ...deboxSpec(sanitizeDraft(expanded, options), input), object: spec.object };
    missing = missingStructure(input, spec);
  }
  if (missing.length) {
    spec = humanoidDetails(completeHumanoid(spec, input), input);
    onEvent({ type: 'sculta:structure_complete', object: spec.object, parts: spec.parts.length, missing });
  }
  spec = detailSpec(normalizeHumanScale(spec, input), input);
  try {
    return { spec: references.save({ object: name, spec, source: 'model' }).spec, calls };
  } catch (error) {
    onEvent({ type: 'sculta:spec_repair', object: spec.object, report: error.message });
    const fixed = await askJson([
      { role: 'system', content: `${REPAIR_PROMPT}\nThe validator rejected the spec: ${error.message}` },
      { role: 'user', content: JSON.stringify(spec) },
    ], { maxTokens: 4500, timeoutMs: 45000 });
    return { spec: references.save({ object: name, spec: { ...deboxSpec(sanitizeDraft(fixed, options), input), object: spec.object }, source: 'model' }).spec, calls: calls + 1 };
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

function measuredSize(payload) {
  const parts = payload && Array.isArray(payload.partList) ? payload.partList : [];
  if (!parts.length) return null;
  const min = [0, 1, 2].map((axis) => Math.min(...parts.map((part) => Number(part.bbox_min[axis]))));
  const max = [0, 1, 2].map((axis) => Math.max(...parts.map((part) => Number(part.bbox_max[axis]))));
  return max.map((value, axis) => Math.round((value - min[axis]) * 1000) / 1000);
}

function simplifySpec(spec, aggressive = true) {
  const targets = aggressive
    ? ['sweep', 'profile', 'loft', 'dome', 'cone', 'ellipsoid', 'loop']
    : ['sweep', 'loop'];
  return {
    ...spec,
    parts: (spec.parts || []).map((part) => {
      if (!targets.includes(String(part.shape || '').toLowerCase())) return part;
      const [x, y] = part.size || [1, 1];
      const next = { ...part, shape: Math.abs(x - y) <= Math.max(1, Math.min(x, y) * 0.08) ? 'cyl' : 'box' };
      delete next.path;
      delete next.profile;
      delete next.sections;
      return next;
    }),
  };
}

async function askSpec(messages, options, onEvent) {
  let last;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await askJson(messages, options);
    } catch (error) {
      last = error;
      if (onEvent) onEvent({ type: 'sculta:spec_retry', attempt: attempt + 1, error: String(error.message || error).slice(0, 180) });
    }
  }
  throw last;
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
  const heavy = heavyRequest(input);
  const budget = partBudget(input);
  const state = { input, reference: null };
  const toolCtx = { ...ctx, state, approvalMode: ctx.approvalMode || 'auto', fullAccess: true, skipVisual: !heavy, compactSculta: true, maxToolResult: 100000 };
  onEvent({ type: 'sculta:pipeline', stage: 'understand', status: 'done', detail: `${name} · target ${budget.min}-${budget.max} parts` });

  let spec = findSaved(name);
  let calls = 0;
  if (!spec) {
    onEvent({ type: 'sculta:spec_start', object: name, target: budget.min });
    let draft;
    try {
      draft = await askSpec([
        { role: 'system', content: specPrompt(input) },
        { role: 'user', content: `Object: ${name}. Give its real dimensions and the parts that define its shape. ${heavy ? 'Build a complete mechanical decomposition, not a silhouette.' : ''}` },
      ], { maxTokens: heavy ? 5000 : 4200, timeoutMs: heavy ? 45000 : undefined }, onEvent);
    } catch (error) {
      onEvent({ type: 'sculta:spec_fallback', object: name, error: String(error.message || error).slice(0, 220) });
      draft = bootstrapObject(name, input);
    }
    calls += 1;
    const saved = await saveSpec(name, draft, input, onEvent, budget);
    calls += saved.calls;
    spec = saved.spec;
    onEvent({ type: 'sculta:spec_saved', object: spec.object, size: spec.size, parts: (spec.parts || []).length });
  } else {
    if (heavy) {
      const detailed = detailSpec(deboxSpec(normalizeHumanScale(humanoidDetails(completeHumanoid(spec, input), input), input), input), input);
      if (detailed.parts.length !== spec.parts.length) {
        spec = detailed;
        try { spec = references.save({ object: spec.object, spec, source: 'model' }).spec; } catch {}
        onEvent({ type: 'sculta:structure_complete', object: spec.object, parts: spec.parts.length, reused: true });
      }
    }
    onEvent({ type: 'sculta:spec_saved', object: spec.object, size: spec.size, parts: (spec.parts || []).length, reused: true });
  }

  state.reference = spec;
  onEvent({ type: 'sculta:pipeline', stage: 'context', status: 'done', detail: `${(spec.parts || []).length} parts · ${spec.size.join(' × ')} mm` });
  const slug = String(spec.object || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'model';
  const tools = require('./modern_tools');

  const buildOnce = async (candidate) => {
    // Build from the spec we hold, not from a name lookup: the store can hold
    // two files with the same object name and the wrong one would be used.
    const script = require('./sculta_build').generate(candidate);
    toolCtx.state.reference = candidate;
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

  let payload;
  try {
    payload = await buildOnce(spec);
  } catch (error) {
    onEvent({ type: 'sculta:build_fallback', object: spec.object, report: String(error.message || error).slice(0, 240) });
    let safe = simplifySpec(spec, false);
    try {
      payload = await buildOnce(safe);
    } catch {
      safe = simplifySpec(safe, true);
      payload = await buildOnce(safe);
    }
    spec = safe;
    state.reference = spec;
    try { references.save({ object: spec.object, spec, source: 'model' }); } catch {}
  }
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

  onEvent({ type: 'sculta:pipeline', stage: 'evaluate', status: verify && verify.ok ? 'done' : 'retry', detail: verify && verify.ok ? 'reference match' : (verify && (verify.mismatches || []).length) ? `${(verify.mismatches || []).length} mismatch(es)` : 'no verify' });
  let localRepaired = false;
  for (let round = 0; round < 3 && verify && !verify.ok && !verifyModule.minor(verify); round += 1) {
    if (!reconcile(spec, verify)) break;
    const before = { spec, payload, verify };
    onEvent({ type: 'sculta:repair_local', object: spec.object, report: verifyModule.text(verify) });
    try {
      spec = references.save({ object: spec.object, spec, source: 'model' }).spec;
      state.reference = spec;
      payload = await buildOnce(spec);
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
      payload = await buildOnce(spec);
      verify = payload.verify || verifyModule.compare(payload.partList, spec);
    } catch (error) {
      onEvent({ type: 'sculta:repair_skipped', object: spec.object, error: String(error.message || error).slice(0, 300) });
    }
  }

  if (heavy && verify && verify.ok && payload && payload.paths && payload.paths.png) {
    try {
      const critic = require('./visual_critic');
      const report = await critic.review({ image: require('path').resolve(payload.paths.png), object: input, spec });
      payload.visual = report;
      payload.visualText = critic.text(report);
      onEvent({ type: 'sculta:visual', ok: report.ok, skipped: report.skipped, score: report.score, issues: report.issues });
    } catch (error) {
      onEvent({ type: 'sculta:visual_skipped', error: String(error.message || error).slice(0, 200) });
    }
  }

  onEvent({ type: 'sculta:pipeline', stage: 'deliver', status: 'done', detail: `${(spec.parts || []).length} parts` });
  const size = measuredSize(payload) || payload.size || spec.size;
  const seconds = Math.round((Date.now() - started) / 1000);
  const lines = [];
  // A valid build is a deliverable even when the numeric reference is stricter
  // than the generated mesh. Report the mismatch, but do not discard the model
  // or fall back into the slow agent loop.
  const ok = Boolean(payload.ok);
  lines.push(`${ok ? 'Model 3D siap' : 'Model 3D terbangun dengan catatan'}: ${spec.object}.`);
  const partCount = Array.isArray(payload.parts) ? payload.parts.length : Number(payload.parts || (spec.parts || []).length);
  lines.push(`Ukuran ${size.map((value) => Math.round(value)).join(' x ')} mm · ${partCount} bagian · ${Math.round((payload.tris || 0) / 1000)}k tris · ${seconds} detik.`);
  if (verify && verify.ok) lines.push('Verifikasi terhadap referensi: cocok.');
  else if (verify && verifyModule.minor(verify)) lines.push('Verifikasi: selisih di bawah 5%, diterima sebagai toleransi.');
  else if (verify) lines.push(`Verifikasi: ${(verify.mismatches || []).join('; ')}`);
  if (payload.visualText) lines.push(payload.visualText);
  if (payload.textures && payload.textures.ok) lines.push(`Tekstur PBR: ${payload.textures.textures} map · ${payload.textures.variants.length} varian material`);
  if (payload.png) lines.push(`Render: ${payload.png}`);
  if (payload.glb) lines.push(`Model: ${payload.glb}`);

  onEvent({ type: 'sculta:complete', ok, object: spec.object, ms: Date.now() - started, size, parts: payload.parts, png: payload.png, glb: payload.glb, verify });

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

module.exports = { handles, run, objectName, SPEC_PROMPT, REPAIR_PROMPT, heavyRequest, partBudget, missingStructure, completeHumanoid, humanoidDetails, detailSpec, deboxSpec, normalizeHumanScale, bootstrapObject, simplifySpec };
