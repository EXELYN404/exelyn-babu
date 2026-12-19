'use strict';

/**
 * Object reference store: the verified specification a 3D build must match.
 * A reference is data about the real object (dimensions, parts, materials),
 * never geometry, so the model still has to build every part from it.
 */

const fs = require('fs');
const path = require('path');

const DIR = process.env.EXELYN_REFERENCE_DIR ? path.resolve(process.env.EXELYN_REFERENCE_DIR) : path.join(__dirname, '..', 'memory', 'reference');
const SOURCES = new Set(['web', 'user', 'model']);
const SHAPES = require('./sculta_build').SHAPES;

function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function fileFor(name) {
  const slug = slugify(name);
  if (!slug) throw new Error('object name is required.');
  return path.join(DIR, `${slug}.json`);
}

function vector3(value, label) {
  if (!Array.isArray(value) || value.length !== 3) throw new Error(`${label} must be [x, y, z].`);
  const numbers = value.map(Number);
  if (numbers.some((entry) => !Number.isFinite(entry) || entry <= 0)) throw new Error(`${label} must be three positive numbers.`);
  return numbers.map((entry) => Math.round(entry * 1000) / 1000);
}

function offset3(value, label) {
  if (value == null) return null;
  if (!Array.isArray(value) || value.length !== 3) throw new Error(`${label} must be [x, y, z].`);
  const numbers = value.map(Number);
  if (numbers.some((entry) => !Number.isFinite(entry))) throw new Error(`${label} must be three numbers.`);
  return numbers.map((entry) => Math.round(entry * 1000) / 1000);
}

function points2(value, label, min) {
  if (!Array.isArray(value) || value.length < min) throw new Error(`${label} needs at least ${min} [r, z] points.`);
  return value.map((entry) => {
    if (!Array.isArray(entry) || entry.length < 2) throw new Error(`${label} points must be [r, z] pairs.`);
    const pair = [Number(entry[0]), Number(entry[1])];
    if (pair.some((number) => !Number.isFinite(number))) throw new Error(`${label} points must be numbers.`);
    if (pair[0] < 0) throw new Error(`${label} radius cannot be negative.`);
    return pair.map((number) => Math.round(number * 1000) / 1000);
  });
}

function points2Signed(value, label, min) {
  if (!Array.isArray(value) || value.length < min) throw new Error(`${label} needs at least ${min} [x, y] points.`);
  return value.map((entry) => {
    if (!Array.isArray(entry) || entry.length < 2) throw new Error(`${label} points must be [x, y] pairs.`);
    const pair = [Number(entry[0]), Number(entry[1])];
    if (pair.some((number) => !Number.isFinite(number))) throw new Error(`${label} points must be numbers.`);
    return pair.map((number) => Math.round(number * 1000) / 1000);
  });
}

function points3(value, label, min) {
  if (!Array.isArray(value) || value.length < min) throw new Error(`${label} needs at least ${min} [x, y, z] points.`);
  return value.map((entry) => {
    if (!Array.isArray(entry) || entry.length < 3) throw new Error(`${label} points must be [x, y, z] triples.`);
    const point = entry.slice(0, 3).map(Number);
    if (point.some((number) => !Number.isFinite(number))) throw new Error(`${label} points must be numbers.`);
    return point.map((number) => Math.round(number * 1000) / 1000);
  });
}

function sectionsOf(value, label) {
  if (!Array.isArray(value) || value.length < 2) throw new Error(`${label} needs at least 2 sections.`);
  return value.map((section, index) => {
    if (!section || typeof section !== 'object') throw new Error(`${label}[${index}] must be { z, points }.`);
    const z = Number(section.z);
    if (!Number.isFinite(z)) throw new Error(`${label}[${index}].z must be a number.`);
    return { z: Math.round(z * 1000) / 1000, points: points2Signed(section.points, `${label}[${index}].points`, 3) };
  });
}

function positive(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number * 1000) / 1000 : 0;
}

function normalizePart(part, index) {
  const label = `parts[${index}]`;
  if (!part || typeof part !== 'object') throw new Error(`${label} must be an object.`);
  const name = String(part.name || '').trim();
  if (!name) throw new Error(`${label}.name is required; use the exact name the build must export.`);
  if (!/^[a-z][a-z0-9_]*$/i.test(name)) throw new Error(`${label}.name "${name}" must be a simple identifier (letters, digits, underscore).`);
  const shape = String(part.shape || '').toLowerCase();
  if (shape && !SHAPES.has(shape)) throw new Error(`${label}.shape "${shape}" is not one of: ${[...SHAPES].join(', ')}.`);
  const normalized = {
    name,
    role: String(part.role || 'body').trim(),
    size: vector3(part.size, `${label}.size`),
    pos: offset3(part.pos, `${label}.pos`),
    material: String(part.material || '').trim(),
    color: String(part.color || '').trim(),
    axis: /^[xyz]$/i.test(String(part.axis || '')) ? String(part.axis).toLowerCase() : '',
    note: String(part.note || '').trim(),
  };
  if (shape) normalized.shape = shape;
  if (shape === 'profile') normalized.profile = points2(part.profile, `${label}.profile`, 3);
  if (shape === 'sweep') normalized.path = points3(part.path, `${label}.path`, 2);
  if (shape === 'loft') normalized.sections = sectionsOf(part.sections, `${label}.sections`);
  if (positive(part.thickness)) normalized.thickness = positive(part.thickness);
  if (positive(part.wall)) normalized.wall = positive(part.wall);
  if (positive(part.radius_bottom)) normalized.radius_bottom = positive(part.radius_bottom);
  if (positive(part.radius_top)) normalized.radius_top = positive(part.radius_top);
  if (part.hollow === true) normalized.hollow = true;
  if (shape === 'dome' && normalized.hollow === true) delete normalized.hollow;
  return normalized;
}

const CLAMP_MM = 5;

function normalizeSpec(input, { object, source, sources }) {
  if (!input || typeof input !== 'object') throw new Error('spec must be an object.');
  let size = vector3(input.size, 'spec.size must be [x, y, z] in mm (x = width, y = height, z = thickness)');
  const parts = Array.isArray(input.parts) ? input.parts.map(normalizePart) : [];
  if (parts.length < 5) throw new Error('spec.parts needs at least 5 entries: the body plus every visible part (display, camera, buttons, ports, badge).');
  const seen = new Set();
  for (const part of parts) {
    const key = part.name.toLowerCase();
    if (seen.has(key)) throw new Error(`duplicate part name "${part.name}".`);
    seen.add(key);
  }
  // A model-written spec often declares a nominal envelope that its own parts
  // do not fill. The parts are the buildable truth: align the envelope so the
  // verifier measures the model it actually received.
  if (source === 'model' && parts.length) {
    const extents = [0, 1, 2].map((axis) => {
      const min = Math.min(...parts.map((part) => Number((part.pos || [0, 0, 0])[axis]) - part.size[axis] / 2));
      const max = Math.max(...parts.map((part) => Number((part.pos || [0, 0, 0])[axis]) + part.size[axis] / 2));
      return Math.round((max - min) * 1000) / 1000;
    });
    const mismatch = Math.max(...size.map((value, axis) => Math.abs(value - extents[axis])));
    if (extents.every((value) => value > 0) && mismatch > Math.max(1, Math.max(...size) * 0.03)) size = extents;
  }
  const half = size.map((value) => value / 2);
  // Models often give positions from the bottom corner (0..size) instead of the
  // object centre. If every part agrees with that convention, shift them once
  // rather than rejecting the whole spec.
  for (let axis = 0; axis < 3; axis += 1) {
    const values = parts.map((part) => Number((part.pos || [0, 0, 0])[axis]) || 0);
    const cornerOrigin = values.every((value) => value >= -1 && value <= size[axis] + 1) && values.some((value) => value > half[axis] + 1);
    if (!cornerOrigin) continue;
    for (const part of parts) {
      const pos = (part.pos || [0, 0, 0]).slice();
      pos[axis] -= half[axis];
      part.pos = pos;
    }
  }
  for (const part of parts) {
    const pos = part.pos || [0, 0, 0];
    for (let axis = 0; axis < 3; axis += 1) {
      if (part.size[axis] > size[axis] + 1) {
        if (part.size[axis] - size[axis] > CLAMP_MM) {
          throw new Error(`part "${part.name}" is ${part.size[axis]} mm on axis ${'xyz'[axis]} but the object is only ${size[axis]} mm.`);
        }
        part.size[axis] = size[axis];
      }
      const overshoot = Math.abs(pos[axis]) + part.size[axis] / 2 - half[axis];
      if (overshoot > 1) {
        const isShell = /^(body|shell|frame|case|housing|chassis)$/i.test(part.name);
        if (overshoot > size[axis] * 0.25 && isShell) {
          throw new Error(`part "${part.name}" sticks out: centre ${pos.join(',')} plus size ${part.size.join(',')} exceeds the ${size.join(' x ')} envelope. pos is the part centre relative to the object centre (0,0,0), not a corner.`);
        }
        // A child component that crosses the shell is seated inside it: a vent,
        // strap or button a few millimetres out is not worth another build.
        if (part.size[axis] > size[axis]) part.size[axis] = size[axis];
        pos[axis] = Math.sign(pos[axis] || 1) * Math.max(0, half[axis] - part.size[axis] / 2);
      }
    }
  }
  const display = parts.find((part) => /display|screen/i.test(part.name) || /^(display|screen)$/i.test(String(part.role).toLowerCase()));
  if (display) {
    const bodyDims = [...size].sort((a, b) => b - a).slice(0, 2);
    const displayDims = [...display.size].sort((a, b) => b - a).slice(0, 2);
    for (let index = 0; index < 2; index += 1) {
      if (displayDims[index] > bodyDims[index] - 2) {
        throw new Error(`display part "${display.name}" is ${display.size.join(' x ')} mm on a ${size.join(' x ')} mm body: leave at least a 1 mm bezel on every side (screen is smaller than the front glass).`);
      }
    }
  }
  // The body is the main shell, not necessarily the whole envelope: a drone body
  // is smaller than its rotor span. Only reject a body that pokes out.
  const body = parts.find((part) => /^(body|shell|frame|case|housing|chassis)$/i.test(part.name) || String(part.role).toLowerCase() === 'body');
  if (body) {
    for (let axis = 0; axis < 3; axis += 1) {
      if (body.size[axis] > size[axis] + 1) {
        throw new Error(`body part "${body.name}" is ${body.size.join(' x ')} mm, larger than the ${size.join(' x ')} mm overall size.`);
      }
    }
  }
  const colors = Array.isArray(input.colors)
    ? input.colors.map((entry) => (typeof entry === 'string' ? { name: entry } : { name: String(entry.name || ''), hex: String(entry.hex || entry.color || '') }))
    : [];
  const features = Array.isArray(input.features) ? input.features.map((entry) => String(entry)).filter(Boolean) : [];
  const FEATURE_PARTS = ['camera', 'lens', 'button', 'port', 'logo', 'speaker', 'flash', 'notch', 'grille', 'sim', 'usb', 'jack', 'screen', 'display', 'battery', 'hinge', 'wheel', 'handle', 'cap', 'lid', 'knob', 'dial', 'strap', 'band', 'stand', 'fan', 'vent', 'switch', 'antenna', 'stylus', 'trackpad', 'keyboard'];
  const partText = (part) => `${part.name} ${part.role || ''}`.toLowerCase();
  for (const feature of features) {
    const words = String(feature).toLowerCase().split(/[^a-z]+/).filter((word) => word.length >= 4 && FEATURE_PARTS.includes(word));
    if (!words.length) continue;
    const covered = words.some((word) => parts.some((part) => partText(part).includes(word) || partText(part).includes(word.replace(/s$/, ''))));
    if (!covered) throw new Error(`feature "${feature}" has no matching part. Add one part for it (its name or role must mention "${words[0]}") or drop the feature.`);
  }
  const now = new Date().toISOString();
  return {
    object: String(object).trim(),
    slug: slugify(object),
    source,
    sources: Array.isArray(sources) ? sources.map((entry) => String(entry)).filter(Boolean) : [],
    units: 'mm',
    size,
    parts,
    colors,
    features,
    notes: String(input.notes || '').trim(),
    created: input.created || now,
    updated: now,
    version: 1,
  };
}

function save(args = {}) {
  const object = String(args.object || '').trim();
  if (!object) throw new Error('object is required, e.g. "iPhone 11".');
  const source = String(args.source || '').toLowerCase();
  if (!SOURCES.has(source)) throw new Error('source must be web, user, or model.');
  const sources = Array.isArray(args.sources)
    ? args.sources.map((entry) => String(entry)).filter(Boolean)
    : parseSources(args.sources);
  if (source === 'web' && !sources.length) throw new Error('source "web" needs at least one source URL (array of links).');
  let spec = args.spec;
  if (typeof spec === 'string') {
    try {
      spec = JSON.parse(spec);
    } catch (err) {
      throw new Error(`spec is not valid JSON: ${err.message}`, { cause: err });
    }
  }
  const existing = get(object);
  const normalized = normalizeSpec({ ...spec, created: existing ? existing.created : undefined }, { object, source, sources });
  fs.mkdirSync(DIR, { recursive: true });
  const file = fileFor(object);
  fs.writeFileSync(file, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
  return { ok: true, file: path.relative(path.join(__dirname, '..'), file), spec: normalized };
}

function readSpec(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function key(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function get(object) {
  if (!object) return null;
  const name = String(object).trim();
  if (/[\\/]/.test(name) && fs.existsSync(name)) return readSpec(name);
  try {
    const file = fileFor(name);
    if (fs.existsSync(file)) return readSpec(file);
  } catch {}
  const wanted = key(name);
  if (!wanted) return null;
  try {
    for (const entry of fs.readdirSync(DIR)) {
      if (entry.endsWith('.json') && key(entry.slice(0, -5)) === wanted) return readSpec(path.join(DIR, entry));
    }
  } catch {}
  return null;
}

function list() {
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR)
    .filter((entry) => entry.endsWith('.json'))
    .map((entry) => {
      try {
        const spec = JSON.parse(fs.readFileSync(path.join(DIR, entry), 'utf8'));
        return {
          object: spec.object,
          slug: spec.slug || entry.replace(/\.json$/, ''),
          size: spec.size,
          parts: (spec.parts || []).length,
          source: spec.source,
          updated: spec.updated,
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
}

function summarize(spec) {
  if (!spec) return '';
  const parts = (spec.parts || []).map((part) => `${part.name} ${part.size.join('x')}mm${part.material ? ` ${part.material}` : ''}`);
  return [
    `REFERENCE ${spec.object} (${spec.source}${spec.sources && spec.sources.length ? `: ${spec.sources[0]}` : ''})`,
    `overall size ${spec.size.join(' x ')} mm`,
    `parts (${parts.length}): ${parts.join(' | ')}`,
    spec.features && spec.features.length ? `features: ${spec.features.join(', ')}` : '',
    'Build every part with these exact names, then read the verify block from sculta_model.',
  ].filter(Boolean).join('\n');
}

function parseSources(value) {
  const text = String(value || '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const list = JSON.parse(text);
      if (Array.isArray(list)) return list.map((entry) => String(entry)).filter(Boolean);
    } catch {}
  }
  return text.split(/[\s,]+/).map((entry) => entry.replace(/^["'\[]+|["'\]]+$/g, '').trim()).filter(Boolean);
}

function hexToRgb(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [Math.round(((value >> 16) & 255) / 255 * 100) / 100, Math.round(((value >> 8) & 255) / 255 * 100) / 100, Math.round((value & 255) / 255 * 100) / 100];
}

function skeleton(spec) {
  if (!spec) return '';
  const lines = ['units("mm")', `# ${spec.object}: ${spec.size.join(' x ')} mm overall. pos is the part centre relative to the object centre. Refine after this draft: cut the openings, add what protrudes, keep the names and sizes.`];
  for (const part of spec.parts || []) {
    const [sx, sy, sz] = part.size;
    const pos = part.pos || [0, 0, 0];
    const color = hexToRgb(part.color) || [0.6, 0.65, 0.7];
    const round = ['lens', 'button', 'port', 'dial', 'knob'].includes(String(part.role || '').toLowerCase());
    const shape = round
      ? `cyl(${Math.round(Math.min(sx, sy) / 2 * 100) / 100}, ${sz}, segs=48, at=(${pos[0]}, ${pos[1]}, ${pos[2]}))`
      : `box(${sx}, ${sy}, ${sz}, at=(${pos[0]}, ${pos[1]}, ${pos[2]})) | bevel(vertical, ${Math.round(Math.min(3, Math.min(sx, sy) / 4) * 100) / 100}, segs=8)`;
    const metal = /metal|alumin|steel|titan/i.test(part.material) ? 0.85 : 0.2;
    lines.push(`${part.name} = ${shape} | mat("${part.name}", color=(${color.join(', ')}), metallic=${metal}, roughness=0.35)`);
  }
  return lines.join('\n');
}

function latest(maxAgeMs = 2 * 60 * 60 * 1000) {
  try {
    let best = null;
    for (const entry of fs.readdirSync(DIR)) {
      if (!entry.endsWith('.json')) continue;
      const spec = readSpec(path.join(DIR, entry));
      if (!spec) continue;
      const stamp = Date.parse(spec.updated || spec.created || 0);
      if (!Number.isFinite(stamp) || Date.now() - stamp > maxAgeMs) continue;
      if (!best || stamp > best.stamp) best = { spec, stamp };
    }
    return best ? best.spec : null;
  } catch {
    return null;
  }
}

module.exports = { DIR, slugify, save, get, list, summarize, skeleton, latest, SOURCES };
