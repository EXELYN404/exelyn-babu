'use strict';

/**
 * Deterministic Sculta-Pipe generator for a saved reference spec.
 * The spec supplies every dimension; this module only translates it into
 * primitives, so the build cannot drift from the reference.
 */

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

const ROUND_NAME = /(mug|cup|glass|bottle|vase|pot|jar|can|barrel|drum|bucket|bowl|planter|tube|knob|dial|wheel|rotor|lens|coin|disc|disk|cap|lid|ring|rim|lip|bulb|ball|sphere|globe|roll|bobbin)/;
const HOLLOW_NAME = /(mug|cup|glass|bottle|vase|pot|jar|can|barrel|drum|bucket|bowl|planter)/;
const HANDLE_NAME = /(handle|grip|bail|loop)/;
const SURFACE_NAME = /(rim|lip|band|badge|logo|label|sticker|trim|stripe|panel|screen|display|grille|vent|seal|gasket|ring)/;
const COATING_NAME = /(coating|paint|finish|glaze|enamel|plating|wrap|sleeve|skin)/;

function roundish(size) {
  const [x, y] = size;
  return Math.abs(x - y) <= Math.max(1, Math.min(x, y) * 0.08);
}

// Boxes for slabs, cylinders for round parts, a torus for a handle: the shape
// follows the part, so a mug is not a brick.
function shapeOf(part, isBody) {
  const name = `${part.name} ${part.role}`.toLowerCase();
  if (HANDLE_NAME.test(name)) return 'torus';
  if (ROUND_NAME.test(name) && roundish(part.size)) return 'cyl';
  if (isBody && roundish(part.size)) return 'cyl';
  return 'box';
}

function isHollow(part, objectName) {
  return HOLLOW_NAME.test(`${objectName || ''} ${part.name} ${part.role}`.toLowerCase()) && roundish(part.size);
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

function generate(spec) {
  if (!spec || !Array.isArray(spec.size)) throw new Error('a saved reference with size is required.');
  const axes = order(spec.size);
  const [width, height, thickness] = oriented(spec.size, axes);
  const parts = (spec.parts || []).map((part) => ({
    name: part.name,
    role: String(part.role || ''),
    material: part.material,
    color: part.color,
    axis: part.axis,
    size: oriented(part.size, axes),
    pos: oriented(part.pos || [0, 0, 0], axes),
  }));
  const body = parts.find((part) => /^(body|shell|frame|case|housing|chassis)$/i.test(part.name) || part.role.toLowerCase() === 'body') || parts[0];
  const display = parts.find((part) => /display|screen/i.test(part.name) || /display|screen/i.test(part.role));
  const rest = parts.filter((part) => part !== body && part !== display);

  // The shell is the body part, not the overall envelope: a lamp base is much
  // smaller than the lamp it carries.
  const [shellW, shellH, shellT] = body.size;
  const shellAt = body.pos.map(round).join(', ');
  const radius = Math.min(12, Math.min(shellW, shellH) * 0.16);
  const lines = ['units("mm")', `# ${spec.object}: ${width} x ${height} x ${thickness} mm from the saved reference`];
  lines.push(`W = ${round(shellW)}`);
  lines.push(`H = ${round(shellH)}`);
  lines.push(`T = ${round(shellT)}`);
  lines.push(`R = ${round(radius)}`);
  const bodyShape = shapeOf(body, true);
  if (bodyShape === 'cyl') {
    lines.push(`_body = cyl(${round(shellW / 2)}, ${round(shellT)}, segs=96, at=(${shellAt})) | bevel(top_rim, ${round(Math.min(2, shellW * 0.03))}, segs=2)`);
  } else {
    lines.push(`_body = box(W, H, T, at=(${shellAt})) | bevel(vertical, R, segs=8)`);
  }

  const cutters = [];
  const faceZ = body.pos[2] + shellT / 2;
  const hollowBody = bodyShape === 'cyl' && isHollow(body, spec.object);
  const wall = Math.max(1.5, shellW * 0.04);
  const cavityR = hollowBody ? shellW / 2 - wall : 0;
  if (hollowBody) {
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
  // A part that sinks into the shell is merged with it by the engine and then
  // disappears from verification, so cut a seat for it first.
  // A surface feature sits on the shell; only parts that sink into it need a seat.
  const placed = rest.map((part) => {
    const label = `${part.name} ${part.role}`.toLowerCase();
    if (HANDLE_NAME.test(label) && bodyShape === 'cyl') {
      // a handle loop hangs off the shell: its inner edge touches the wall
      const axis = 'xyz'.indexOf(surfaceAxis(part, body));
      const outer = Math.max(...part.size);
      const tube = Math.min(...part.size);
      const loop = (outer - tube) / 2;
      const sign = Math.sign(part.pos[axis]) || 1;
      const pos = part.pos.slice();
      pos[axis] = body.pos[axis] + sign * (body.size[axis] / 2 + loop + tube / 2 - 1);
      return { ...part, pos };
    }
    if (COATING_NAME.test(label)) return part;
    if (!SURFACE_NAME.test(`${part.name} ${part.role}`.toLowerCase())) return part;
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
    && !COATING_NAME.test(`${part.name} ${part.role}`.toLowerCase()));
  embedded.forEach((part, index) => {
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
  lines.push(`${body.name} = ${bodySource} | mat("${body.name}", color=(${colorOf(body)}), metallic=${metalOf(body)}, roughness=${roughOf(body)})`);
  if (display) {
    const onTop = display.pos.every((value) => Math.abs(value) < 0.01);
    const displayPos = onTop ? [body.pos[0], body.pos[1], faceZ - display.size[2] / 2 + 0.1] : display.pos;
    lines.push(`${display.name} = box(${round(display.size[0])}, ${round(display.size[1])}, ${round(display.size[2])}, at=(${displayPos.map(round).join(', ')})) | bevel(vertical, ${round(Math.max(1, radius - 2))}, segs=8) | mat("${display.name}", color=(${colorOf(display)}), metallic=0, roughness=0.08)`);
  }

  for (const part of placed) {
    const [sx, sy, sz] = part.size;
    const at = part.pos.map(round).join(', ');
    const aspect = Math.max(sx, sy) / Math.max(0.01, Math.min(sx, sy));
    const roundSurface = aspect < 1.6 && /lens|dial|knob|screw|button|port|rotor|motor|wheel|cap|foot|bolt/i.test(`${part.role} ${part.name}`);
    const axis = surfaceAxis(part, body);
    const along = axis === 'x' ? sx : axis === 'y' ? sy : sz;
    const across = axis === 'x' ? Math.min(sy, sz) : axis === 'y' ? Math.min(sx, sz) : Math.min(sx, sy);
    const radius = across / 2;
    let shape;
    const kind = shapeOf(part, false);
    const bandName = /(band|stripe|collar|trim|ring)/.test(`${part.name} ${part.role}`.toLowerCase());
    const bandOnRoundBody = bodyShape === 'cyl' && bandName
      && !/(base|bottom|foot|top|seat|lid)/.test(`${part.name} ${part.role}`.toLowerCase())
      && Math.max(sx, sy) / 2 > shellW / 2;
    const coating = COATING_NAME.test(`${part.name} ${part.role}`.toLowerCase());
    if (coating && bodyShape === 'cyl') {
      // a finish wraps the shell as a thin sleeve instead of filling it
      const radiusOut = shellW / 2 + 0.4;
      shape = `pipe(${round(radiusOut)}, ${round(Math.max(1, radiusOut - 0.8))}, ${round(sz * 0.9)}, segs=96, at=(${at}))`;
    } else if (coating) {
      shape = `box(${round(sx)}, ${round(sy)}, ${round(sz)}, at=(${at})) | bevel(vertical, ${round(Math.min(3, Math.min(sx, sy) / 4))}, segs=8)`;
    }
    const openRim = !coating && hollowBody && /(rim|lip|mouth|collar)/.test(`${part.name} ${part.role}`.toLowerCase()) && Math.max(sx, sy) / 2 > cavityR;
    if (shape) {
      // coating already resolved the geometry
    } else if (openRim) {
      // the rim of a hollow body is a ring, not a lid
      shape = `pipe(${round(Math.max(sx, sy) / 2)}, ${round(cavityR)}, ${round(sz)}, segs=96, at=(${at}))`;
    } else if (bandOnRoundBody) {
      // a decorative band is a tube around the shell, not a disc inside it
      const outer = Math.max(sx, sy) / 2;
      const inner = Math.max(1, Math.min(outer - 1, shellW / 2 - 0.5));
      shape = `pipe(${round(outer)}, ${round(inner)}, ${round(sz)}, segs=96, at=(${at}))`;
    } else if (kind === 'torus') {
      const outer = Math.max(sx, sy, sz);
      const tube = Math.min(sx, sy, sz);
      shape = `torus(${round((outer - tube) / 2)}, ${round(tube / 2)}, segs=48, rings=16) | rot(90, 0, 0) | move(${at})`;
    } else if (roundSurface || kind === 'cyl' || (bodyShape === 'cyl' && roundish(part.size))) {
      const chamfer = round(Math.min(0.6, Math.max(0.15, along / 6)));
      shape = `cyl(${round(radius)}, ${round(along)}, segs=48, axis=${axis}, at=(${at})) | bevel(top_rim, ${chamfer}, segs=2)`;
      if (/lens/i.test(`${part.role} ${part.name}`)) {
        // barrel plus glass so a lens is not a bare disc
        shape = `union([cyl(${round(radius)}, ${round(along * 0.7)}, segs=48, axis=${axis}, at=(${at})), cyl(${round(radius * 0.62)}, ${round(along)}, segs=48, axis=${axis}, at=(${at}))])`;
      }
    } else {
      shape = `box(${round(sx)}, ${round(sy)}, ${round(sz)}, at=(${at})) | bevel(vertical, ${round(Math.min(3, Math.min(sx, sy) / 4))}, segs=8)`;
    }
    lines.push(`${part.name} = ${shape} | mat("${part.name}", color=(${colorOf(part)}), metallic=${metalOf(part)}, roughness=${roughOf(part)})`);
  }
  return lines.join('\n');
}

module.exports = { generate, order, oriented };
