'use strict';

const MODEL_TOOL = 'sculta_model';
const CREATE = /\b(?:buat|buatkan|bikin|bikinin|modelkan|create|make|generate|design|desain|render|cetak|print)\b/i;
const THREED = /(?:\b3d\b|3-d\b|\.glb\b|\.stl\b|\bmesh\b|\bcetak 3d\b|\bprintable\b|roda gigi|spur gear|\bgear\b)/i;
const UI_CONTEXT = /\b(?:viewport|three\.js|webgl|shader|hud|mascot|canvas|scene|css|button|panel)\b/i;
const READ_ONLY = new Set([
  'read_file', 'list_files', 'search_files', 'file_info', 'tree',
  'tool_search', 'tool_describe', 'capability_list', 'ask_oracle',
  'toolset_list', 'toolset_enable', 'tools_list', 'help', 'clarify',
  'todo_read', 'todo_write', 'memory_search', 'memory_read', 'memory_save',
  'skill_view', 'skill_list', 'skill_save', 'invoke_skill',
  'web_search', 'web_fetch', 'open_page', 'vision_describe',
]);

function is3DModelRequest(state = {}) {
  const request = String(state.input || state.request || '');
  if (!request || !CREATE.test(request) || !THREED.test(request)) return false;
  if (UI_CONTEXT.test(request) && !/\b(?:model|mesh|glb|printable|roda gigi|gear)\b/i.test(request)) return false;
  return true;
}

function offered(ctx = {}) {
  if (Array.isArray(ctx.tools)) return ctx.tools.includes(MODEL_TOOL);
  try {
    const tools = require('./modern_tools');
    const entry = tools.get(MODEL_TOOL);
    return Boolean(entry) && tools.isAllowed(entry, ctx);
  } catch {
    return false;
  }
}

function appliesTo(state = {}, ctx = {}) {
  if (ctx.strict3d === false) return false;
  if (!offered(ctx)) return false;
  return is3DModelRequest(state);
}

function message(name) {
  return [
    `3D MODEL REQUEST: ${name} is blocked because no 3D model exists yet.`,
    'Call sculta_model with Sculta-Pipe code. Decompose the object into 6-12 named parts with real mm sizes; one box or one cylinder is not a deliverable.',
    'units("mm")',
    '_shell = box(77.6, 163, 8.3, z0=0) | bevel(vertical, 12, segs=8) | bevel(top_rim, 1.1, segs=3)',
    '_island = box(37, 37, 2, at=(-17.1, 60.3, -0.9)) | bevel(vertical, 9.5, segs=8)',
    'phone = add(_shell, _island) | mat("titanium", color=(0.55,0.58,0.62), metallic=0.9, roughness=0.28)',
    'The tool exports .glb/.stl/.step plus a PNG and returns parts/tris/size with quality.findings you must fix before reporting. OpenSCAD or .scad files are not a deliverable.',
  ].join('\n');
}

function check(state = {}, ctx = {}, name = '') {
  if (!appliesTo(state, ctx)) return null;
  if (state.scultaUsed) return null;
  if (name === MODEL_TOOL || READ_ONLY.has(name)) return null;
  return message(name);
}

function note(state, name) {
  if (name === MODEL_TOOL && state) state.scultaUsed = true;
}

module.exports = { MODEL_TOOL, is3DModelRequest, appliesTo, check, note };
