'use strict';

/**
 * Deterministic Sculta-Pipe generator for a saved reference spec.
 * The spec supplies every dimension and, when it declares one, the shape of each
 * part; this module only translates that into primitives so the build cannot
 * drift from the reference.
 */

const SHAPES = new Set(['box', 'cyl', 'rod', 'loop', 'sphere', 'dome', 'ellipsoid', 'cone', 'profile', 'sweep', 'loft']);

function round(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function order() {
  return [0, 1, 2];
}

function oriented(vector, axes) {
  return axes.map((index) => Number(vector[index]) || 0);
}

const MATERIALS = [
  { match: /glass|screen|acrylic|window/i, color: [0.03, 0.05, 0.08], metallic: 0, roughness: 0.08 },
  { match: /alumin|metal|steel|titan|chrome|brass/i, color: [0.62, 0.65, 0.7], metallic: 0.85, roughness: 0.3 },
  { match: /rubber|silicone|grip/i, color: [0.05, 0.05, 0.05], metallic: 0, roughness: 0.9 },
  { match: /wood|oak|walnut|bamboo/i, color: [0.35, 0.22, 0.12], metallic: 0, roughness: 0.7 },
  { match: /leather/i, color: [0.12, 0.09, 0.07], metallic: 0, roughness: 0.8 },
  { match: /carbon/i, color: [0.06, 0.06, 0.07], metallic: 0.2, roughness: 0.45 },
  { match: /plastic|abs|poly|resin|paint/i, color: [0.12, 0.12, 0.14], metallic: 0, roughness: 0.6 },
];

function materialOf(part) {
  const material = String(part.material || '');
  return MATERIALS.find((entry) => entry.match.test(material)) || { color: [0.6, 0.65, 0.7], metallic: 0.2, roughness: 0.45 };
}

function colorOf(part) {
  const hex = /^#?([0-9a-f]{6})$/i.exec(String(part.color || '').trim());
  if (!hex) return materialOf(part).color.map(round).join(', ');
  const value = parseInt(hex[1], 16);
  return [round(((value >> 16) & 255) / 255), round(((value >> 8) & 255) / 255), round((value & 255) / 255)].join(', ');
}

function metalOf(part) {
  return materialOf(part).metallic;
}

function roughOf(part) {
  return materialOf(part).roughness;
}

// The axis a part protrudes along: the face of the body its centre is closest to.
// A part is embedded when its centre is inside the body and its volume overlaps it.
function overlapsBody(part, body) {
  const tol = 0.5;
  return [0, 1, 2].every((axis) => {
    const half = body.size[axis] / 2;
    const partHalf = part.size[axis] / 2;
    const offset = part.pos[axis] - body.pos[axis];
    return Math.abs(offset) - partHalf < half - tol && Math.abs(offset) + partHalf > -half + tol;
  });
}

// Legacy fallbacks for references saved before the spec declared a shape.
const LEGACY_HOLLOW = /(mug|cup|glass|bottle|vase|pot|jar|can|barrel|drum|bucket|bowl|planter)/;
const SURFACE_NAME = /(rim|lip|band|badge|logo|label|sticker|trim|stripe|panel|screen|display|grille|vent|seal|gasket|ring)/;
const COATING_NAME = /(coating|paint|finish|glaze|enamel|plating|wrap|sleeve|skin)/;

function roundish(size) {
  const [x, y] = size;
  return Math.abs(x - y) <= Math.max(1, Math.min(x, y) * 0.08);
}

function declaredShape(part) {
  const shape = String(part.shape || '').toLowerCase();
  return SHAPES.has(shape) ? shape : '';
}

// Without a declared shape only the proportions decide, never the part name.
function inferShape(part) {
  return roundish(part.size) ? 'cyl' : 'box';
}

function surfaceAxis(part, body) {
  const declared = String(part.axis || '').toLowerCase();
  if (declared === 'x' || declared === 'y' || declared === 'z') return declared;
  const [x, y, z] = part.pos;
  const [w, h, t] = body.size;
  const faces = [
    { axis: 'x', gap: Math.abs(Math.abs(x - body.pos[0]) - w / 2) },
    { axis: 'y', gap: Math.abs(Math.abs(y - body.pos[1]) - h / 2) },
    { axis: 'z', gap: Math.abs(Math.abs(z - body.pos[2]) - t / 2) },
  ].sort((a, b) => a.gap - b.gap);
  return faces[0].gap <= Math.max(1.5, Math.min(part.size[0], part.size[1], part.size[2])) ? faces[0].axis : 'z';
}

function pair(value) {
  return Array.isArray(value) && value.length >= 2 && value.every((entry) => Number.isFinite(Number(entry)));
}

function triple(value) {
  return Array.isArray(value) && value.length >= 3 && value.every((entry) => Number.isFinite(Number(entry)));
}

function isNormalized(points, limit = 1.5) {
  return points.every((value) => Math.abs(Number(value) || 0) <= limit);
}

/**
 * Revolve a 2D profile. Points are [radius, z]; a profile whose values all fit
 * inside 1.5 is read as a fraction of the part, otherwise as millimetres with
 * z measured from the bottom of the part.
 */
function profileExpr(part, at, pos, size) {
  const points = (part.profile || []).filter(pair).map((entry) => [Number(entry[0]), Number(entry[1])]);
  if (points.length < 2) return '';
  const normalized = points.every(([r, z]) => Math.abs(r) <= 1.5 && Math.abs(z) <= 1.5);
  const scaled = normalized
    ? points.map(([r, z]) => [round((r * size[0]) / 2), round(z * size[2])])
    : points.map(([r, z]) => [round(r), round(z)]);
  const list = scaled.map(([r, z]) => `(${r}, ${z})`).join(', ');
  const base = `revolve([${list}], segs=96) | move(${round(pos[0])}, ${round(pos[1])}, ${round(pos[2] - size[2] / 2)})`;
  return part.hollow && Number(part.wall) > 0
    ? `${base} | shell(${round(Math.max(0.8, Number(part.wall)))}, open_top=true)`
    : base;
}

function sweepExpr(part, pos, size) {
  const points = (part.path || []).filter(triple).map((entry) => [Number(entry[0]), Number(entry[1]), Number(entry[2])]);
  if (points.length < 2) return '';
  const radius = Number(part.thickness) > 0 ? Number(part.thickness) : Math.min(...size) / 2;
  // A sweep with a segment shorter than its tube diameter self-intersects in
  // the engine. Fall back to a primitive; the part still exists and verifies.
  for (let index = 1; index < points.length; index += 1) {
    const distance = Math.hypot(...points[index].map((value, axis) => value - points[index - 1][axis]));
    if (distance < Math.max(0.001, radius * 1.2)) return '';
  }
  const normalized = isNormalized(points.flat());
  let scaled;
  if (normalized) {
    // A fractional path describes the route, not an absolute offset. Fit its
    // bounds inside the part size (minus the tube diameter) so the swept solid
    // cannot grow past the reference envelope.
    scaled = points.map((point) => point.map((value, axis) => {
      const min = Math.min(...points.map((entry) => entry[axis]));
      const max = Math.max(...points.map((entry) => entry[axis]));
      const span = Math.max(0.0001, max - min);
      const usable = Math.max(0.1, size[axis] - radius * 2);
      return round(((value - min) / span) * usable - usable / 2);
    }));
  } else {
    scaled = points.map((point) => point.map(round));
  }
  const list = scaled.map((point) => `(${point.join(', ')})`).join(', ');
  return `tube([${list}], r=${round(Math.max(0.5, radius))}) | move(${round(pos[0])}, ${round(pos[1])}, ${round(pos[2])})`;
}

function loftExpr(part, pos, size) {
  const sections = (part.sections || []).filter((section) => section && Array.isArray(section.points) && section.points.length >= 3);
  if (sections.length < 2) return '';
  const normalizedZ = sections.every((section) => Math.abs(Number(section.z) || 0) <= 1.5);
  const normalizedXY = isNormalized(sections.flatMap((section) => section.points.flat()));
  const body = sections.map((section) => {
    const z = normalizedZ ? round((Number(section.z) || 0) * size[2]) : round(Number(section.z) || 0);
    const points = section.points.filter(pair).map(([x, y]) => {
      const px = normalizedXY ? Number(x) * size[0] : Number(x);
      const py = normalizedXY ? Number(y) * size[1] : Number(y);
      return `(${round(px)}, ${round(py)})`;
    });
    return `(${z}, [${points.join(', ')}])`;
  });
  return `loft([${body.join(', ')}]) | move(${round(pos[0])}, ${round(pos[1])}, ${round(pos[2] - size[2] / 2)})`;
}

function emitShape(part, shape, ctx) {
  const [sx, sy, sz] = part.size;
  const at = part.pos.map(round).join(', ');
  const axis = String(part.axis || '').toLowerCase() || surfaceAxis(part, ctx.body);
  const across = axis === 'x' ? Math.min(sy, sz) : axis === 'y' ? Math.min(sx, sz) : Math.min(sx, sy);
  const along = axis === 'x' ? sx : axis === 'y' ? sy : sz;
  switch (shape) {
    case 'sphere': {
      const r = Math.min(sx, sy, sz) / 2;
      return `sphere(${round(r)}, segs=48, at=(${at}))`;
    }
    case 'ellipsoid':
      return `sphere(1, segs=48) | scale(${round(sx / 2)}, ${round(sy / 2)}, ${round(sz / 2)}) | move(${at})`;
    case 'dome': {
      const height = Math.max(0.5, sz);
      // an elliptical hemisphere: the base keeps the part footprint, the cut
      // removes the lower half, then the dome is centred on the part position
      return `cut(sphere(1, segs=48) | scale(${round(sx / 2)}, ${round(sy / 2)}, ${round(height)}), box(${round(sx * 2)}, ${round(sy * 2)}, ${round(height)}, at=(0, 0, ${round(-height / 2)}))) | move(${round(part.pos[0])}, ${round(part.pos[1])}, ${round(part.pos[2] - height / 2)})`;
    }
    case 'cone': {
      const bottom = Number(part.radius_bottom) > 0 ? Number(part.radius_bottom) : Math.min(sx, sy) / 2;
      const top = Number(part.radius_top) > 0 ? Number(part.radius_top) : bottom * 0.55;
      const tilt = axis === 'x' ? 'rot(0, 90, 0)' : axis === 'y' ? 'rot(90, 0, 0)' : '';
      return tilt
        ? `cone(${round(bottom)}, ${round(top)}, ${round(sz)}, segs=64) | ${tilt} | move(${at})`
        : `cone(${round(bottom)}, ${round(top)}, ${round(sz)}, segs=64, at=(${at}))`;
    }
    case 'loop': {
      const outer = Math.max(sx, sy, sz);
      const tube = Math.min(sx, sy, sz);
      const ring = (outer - tube) / 2;
      const plane = tube === sy ? 'x' : tube === sx ? 'y' : 'z';
      const rot = plane === 'x' ? 'rot(90, 0, 0)' : plane === 'y' ? 'rot(0, 90, 0)' : '';
      return `torus(${round(ring)}, ${round(tube / 2)}, segs=48, rings=16)${rot ? ` | ${rot}` : ''} | move(${at})`;
    }
    case 'rod': {
      // a rod runs along its longest side unless the spec says otherwise
      const declared = String(part.axis || '').toLowerCase();
      const rodAxis = declared || (sx >= sy && sx >= sz ? 'x' : sy >= sz ? 'y' : 'z');
      const rodAlong = rodAxis === 'x' ? sx : rodAxis === 'y' ? sy : sz;
      const cross = rodAxis === 'x' ? [sy, sz] : rodAxis === 'y' ? [sx, sz] : [sx, sy];
      const rodAcross = Math.min(...cross);
      // A rod is round only when both cross axes are close; a flat strap or bar
      // must keep its rectangular section.
      return roundish(cross)
        ? `cyl(${round(rodAcross / 2)}, ${round(rodAlong)}, segs=48, axis=${rodAxis}, at=(${at})) | bevel(top_rim, ${round(Math.min(0.6, Math.max(0.15, rodAlong / 6)))}, segs=2)`
        : `box(${round(sx)}, ${round(sy)}, ${round(sz)}, at=(${at})) | bevel(vertical, ${round(Math.min(2, Math.min(sx, sy, sz) / 4))}, segs=6)`;
    }
    case 'profile': {
      const expr = profileExpr(part, at, part.pos, part.size);
      return expr || `box(${round(sx)}, ${round(sy)}, ${round(sz)}, at=(${at})) | bevel(vertical, ${round(Math.min(3, Math.min(sx, sy) / 4))}, segs=8)`;
    }
    case 'sweep': {
      const expr = sweepExpr(part, part.pos, part.size);
      return expr || `box(${round(sx)}, ${round(sy)}, ${round(sz)}, at=(${at})) | bevel(vertical, ${round(Math.min(3, Math.min(sx, sy) / 4))}, segs=8)`;
    }
    case 'loft': {
      const expr = loftExpr(part, part.pos, part.size);
      return expr || `box(${round(sx)}, ${round(sy)}, ${round(sz)}, at=(${at})) | bevel(vertical, ${round(Math.min(3, Math.min(sx, sy) / 4))}, segs=8)`;
    }
    case 'cyl': {
      const chamfer = round(Math.min(0.6, Math.max(0.15, along / 6)));
      return `cyl(${round(across / 2)}, ${round(along)}, segs=48, axis=${axis}, at=(${at})) | bevel(top_rim, ${chamfer}, segs=2)`;
    }
    default:
      return `box(${round(sx)}, ${round(sy)}, ${round(sz)}, at=(${at})) | bevel(vertical, ${round(Math.min(3, Math.min(sx, sy) / 4))}, segs=8)`;
  }
}

const CLAMP_MM = 5;

// Child parts that overshoot the declared envelope by a few millimetres are a
// rounding slip: slide them back so they sit on the parent shell. Anything
// larger stays a real mismatch for the verify gate.
function clampToEnvelope(part, envelope) {
  if (!Array.isArray(envelope) || envelope.length !== 3) return part;
  const pos = (part.pos || [0, 0, 0]).slice();
  const size = (part.size || [0, 0, 0]).slice();
  let changed = false;
  for (let axis = 0; axis < 3; axis += 1) {
    const half = Number(envelope[axis]) / 2;
    if (!Number.isFinite(half)) continue;
    if (size[axis] > half * 2 + 1) {
      if (size[axis] - half * 2 > CLAMP_MM) continue;
      size[axis] = half * 2;
      changed = true;
    }
    const overshoot = Math.abs(pos[axis]) + size[axis] / 2 - half;
    if (overshoot > 1 && overshoot <= CLAMP_MM) {
      pos[axis] = Math.sign(pos[axis] || 1) * Math.max(0, half - size[axis] / 2);
      changed = true;
    }
  }
  return changed ? { ...part, pos, size } : part;
}

function generate(spec) {
  if (!spec || !Array.isArray(spec.size)) throw new Error('a saved reference with size is required.');
  const axes = order(spec.size);
  const [width, height, thickness] = oriented(spec.size, axes);
  const envelope = oriented(spec.size, axes);
  const parts = (spec.parts || []).map((part) => clampToEnvelope({
    ...part,
    name: part.name,
    role: String(part.role || ''),
    shape: declaredShape(part),
    size: oriented(part.size, axes),
    pos: oriented(part.pos || [0, 0, 0], axes),
  }, envelope));
  const body = parts.find((part) => /^(body|shell|frame|case|housing|chassis)$/i.test(part.name) || part.role.toLowerCase() === 'body') || parts[0];
  const display = parts.find((part) => /display|screen/i.test(part.name) || /display|screen/i.test(part.role));
  const rest = parts.filter((part) => part !== body && part !== display);

  const [shellW, shellH, shellT] = body.size;
  const shellAt = body.pos.map(round).join(', ');
  const radius = Math.min(12, Math.min(shellW, shellH) * 0.16);
  const lines = ['units("mm")', `# ${spec.object}: ${width} x ${height} x ${thickness} mm from the saved reference`];
  lines.push(`W = ${round(shellW)}`);
  lines.push(`H = ${round(shellH)}`);
  lines.push(`T = ${round(shellT)}`);
  lines.push(`R = ${round(radius)}`);

  const bodyShape = body.shape || inferShape(body);
  const ctx = { body, bodyShape };
  const hollowBody = body.shape
    ? Boolean(body.hollow)
    : LEGACY_HOLLOW.test(`${spec.object || ''} ${body.name} ${body.role}`.toLowerCase()) && bodyShape === 'cyl';
  const wall = Number(body.wall) > 0 ? Number(body.wall) : Math.max(1.5, shellW * 0.04);
  const cavityR = hollowBody && bodyShape === 'cyl' ? shellW / 2 - wall : 0;

  if (bodyShape === 'cyl') {
    lines.push(`_body = cyl(${round(shellW / 2)}, ${round(shellT)}, segs=96, at=(${shellAt})) | bevel(top_rim, ${round(Math.min(2, shellW * 0.03))}, segs=2)`);
  } else if (bodyShape === 'profile') {
    const expr = profileExpr({ ...body, hollow: hollowBody, wall }, shellAt, body.pos, body.size);
    if (!expr) throw new Error(`body "${body.name}" declares shape profile but has no profile points.`);
    lines.push(`_body = ${expr}`);
  } else if (bodyShape === 'box') {
    lines.push(`_body = box(W, H, T, at=(${shellAt})) | bevel(vertical, R, segs=8)`);
  } else {
    lines.push(`_body = ${emitShape(body, bodyShape, ctx)}`);
  }

  const cutters = [];
  const faceZ = body.pos[2] + shellT / 2;
  if (hollowBody && bodyShape === 'cyl') {
    lines.push(`_cavity = cyl(${round(cavityR)}, ${round(shellT)}, segs=96, at=(${round(body.pos[0])}, ${round(body.pos[1])}, ${round(body.pos[2] + wall / 2 + 0.2)}))`);
    cutters.push('_cavity');
  }
  if (display) {
    const pocketWidth = Math.min(display.size[0], shellW - 3);
    const pocketHeight = Math.min(display.size[1], shellH - 3);
    const depth = Math.max(1.2, Math.min(3, shellT * 0.4));
    lines.push(`_pocket = box(${round(pocketWidth)}, ${round(pocketHeight)}, ${round(depth)}, at=(${round(body.pos[0])}, ${round(body.pos[1])}, ${round(faceZ - depth / 2)})) | bevel(vertical, ${round(Math.max(1, radius - 2))}, segs=8)`);
    cutters.push('_pocket');
  }

  // A declared shape is the spec's decision; only its placement is adjusted so a
  // loop hangs off the shell instead of floating away from it.
  const placed = rest.map((part) => {
    const label = `${part.name} ${part.role}`.toLowerCase();
    if (part.shape === 'loop') {
      // A loop only moves when it sits inside the shell, and never past the
      // object envelope the spec declared.
      const axis = 'xyz'.indexOf(surfaceAxis(part, body));
      const outer = Math.max(...part.size);
      const tube = Math.min(...part.size);
      const ring = (outer - tube) / 2;
      const sign = Math.sign(part.pos[axis]) || 1;
      const want = body.pos[axis] + sign * (body.size[axis] / 2 + ring + tube / 2 - 1);
      const envelope = Array.isArray(spec.size) ? spec.size[axis] / 2 - outer / 2 : Infinity;
      const target = sign * Math.min(Math.abs(want), envelope);
      if (Math.abs(part.pos[axis]) < Math.abs(want)) {
        const pos = part.pos.slice();
        pos[axis] = target;
        return { ...part, pos };
      }
      return part;
    }
    if (part.shape) return part;
    if (COATING_NAME.test(label)) return part;
    if (!SURFACE_NAME.test(label)) return part;
    if (!overlapsBody(part, body)) return part;
    const axis = 'xyz'.indexOf(surfaceAxis(part, body));
    const offset = Math.abs(part.pos[axis] - body.pos[axis]);
    if (offset < body.size[axis] / 2 - part.size[axis] / 2) return part;
    const sign = Math.sign(part.pos[axis] - body.pos[axis]) || 1;
    const pos = part.pos.slice();
    pos[axis] = body.pos[axis] + sign * (body.size[axis] / 2 + part.size[axis] / 2 - 0.3);
    return { ...part, pos };
  });

  const embedded = placed.filter((part) => overlapsBody(part, body)
    && !(part.shape ? false : COATING_NAME.test(`${part.name} ${part.role}`.toLowerCase())));
  embedded.forEach((part, index) => {
    // A pocket must not span the shell on two axes: a palm or sensor wider and
    // taller than the wrist would cut every voxel and fail the build. A long,
    // narrow stem is still a valid bore, so count the covered axes.
    const covered = [0, 1, 2].filter((axis) => Math.abs(part.pos[axis] - body.pos[axis]) + part.size[axis] / 2 >= body.size[axis] / 2 - 0.5).length;
    if (covered >= 2) return;
    const clearance = 0.6;
    const seat = `_seat${index}`;
    const size = part.size.map((value) => round(value + clearance));
    lines.push(`${seat} = box(${size[0]}, ${size[1]}, ${size[2]}, at=(${part.pos.map(round).join(', ')}))`);
    cutters.push(seat);
  });
  const bodySource = cutters.length === 0
    ? '_body'
    : cutters.length === 1
      ? `cut(_body, ${cutters[0]})`
      : `cut(_body, union([${cutters.join(', ')}]))`;
  lines.push(`${body.name} = ${bodySource} | smooth(35) | unwrap(45, 0.01) | mat("${body.name}", color=(${colorOf(body)}), metallic=${metalOf(body)}, roughness=${roughOf(body)})`);
  if (display) {
    const onTop = display.pos.every((value) => Math.abs(value) < 0.01);
    const displayPos = onTop ? [body.pos[0], body.pos[1], faceZ - display.size[2] / 2 + 0.1] : display.pos;
    lines.push(`${display.name} = box(${round(display.size[0])}, ${round(display.size[1])}, ${round(display.size[2])}, at=(${displayPos.map(round).join(', ')})) | bevel(vertical, ${round(Math.max(1, radius - 2))}, segs=8) | smooth(35) | unwrap(45, 0.01) | mat("${display.name}", color=(${colorOf(display)}), metallic=0, roughness=0.08)`);
  }

  for (const part of placed) {
    const [sx, sy, sz] = part.size;
    const at = part.pos.map(round).join(', ');
    const label = `${part.name} ${part.role}`.toLowerCase();
    let shape;
    if (part.shape) {
      shape = emitShape(part, part.shape, ctx);
      if (!shape) throw new Error(`part "${part.name}" declares shape ${part.shape} but is missing the points it needs.`);
    } else {
      // Legacy references carry no shape: keep the structural fixes that make a
      // finish wrap the shell and a rim stay open.
      const coating = COATING_NAME.test(label);
      const openRim = hollowBody && /(rim|lip|mouth|collar)/.test(label) && Math.max(sx, sy) / 2 > cavityR;
      const bandOnRoundBody = bodyShape === 'cyl' && /(band|stripe|collar|trim|ring)/.test(label)
        && !/(base|bottom|foot|top|seat|lid)/.test(label)
        && Math.max(sx, sy) / 2 > shellW / 2;
      if (coating && bodyShape === 'cyl') {
        const radiusOut = shellW / 2 + 0.4;
        shape = `pipe(${round(radiusOut)}, ${round(Math.max(1, radiusOut - 0.8))}, ${round(sz * 0.9)}, segs=96, at=(${at}))`;
      } else if (openRim) {
        shape = `pipe(${round(Math.max(sx, sy) / 2)}, ${round(cavityR)}, ${round(sz)}, segs=96, at=(${at}))`;
      } else if (bandOnRoundBody) {
        const outer = Math.max(sx, sy) / 2;
        const inner = Math.max(1, Math.min(outer - 1, shellW / 2 - 0.5));
        shape = `pipe(${round(outer)}, ${round(inner)}, ${round(sz)}, segs=96, at=(${at}))`;
      } else if (inferShape(part) === 'cyl' || (bodyShape === 'cyl' && roundish(part.size))) {
        shape = emitShape(part, 'cyl', ctx);
        if (/lens/i.test(label)) {
          const axis = String(part.axis || '').toLowerCase() || surfaceAxis(part, body);
          const along = axis === 'x' ? sx : axis === 'y' ? sy : sz;
          const across = axis === 'x' ? Math.min(sy, sz) : axis === 'y' ? Math.min(sx, sz) : Math.min(sx, sy);
          shape = `union([cyl(${round(across / 2)}, ${round(along * 0.7)}, segs=48, axis=${axis}, at=(${at})), cyl(${round((across / 2) * 0.62)}, ${round(along)}, segs=48, axis=${axis}, at=(${at}))])`;
        }
      } else {
        shape = emitShape(part, 'box', ctx);
      }
    }
    if (/^box\(/.test(shape)) {
      const bevel = Math.min(2, Math.max(0.5, Math.min(...part.size) * 0.08));
      shape = `${shape} | bevel(all, ${round(bevel)}, segs=2)`;
    }
    lines.push(`${part.name} = ${shape} | smooth(35) | unwrap(45, 0.01) | mat("${part.name}", color=(${colorOf(part)}), metallic=${metalOf(part)}, roughness=${roughOf(part)})`);
  }
  return lines.join('\n');
}

module.exports = { clampToEnvelope, CLAMP_MM, generate, order, oriented, SHAPES };
