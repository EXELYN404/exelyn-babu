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
  return Array.isArray(ctx.tools) && ctx.tools.includes(MODEL_TOOL);
}

function appliesTo(state = {}, ctx = {}) {
  if (ctx.strict3d === false) return false;
  if (!offered(ctx)) return false;
  return is3DModelRequest(state);
}

function message(name) {
  return [
    `3D MODEL REQUEST: ${name} is blocked because no 3D model exists yet.`,
    'Call sculta_model with Sculta-Pipe code first (Z-up, meters, one statement per line):',
    'a = gear(24, m=2.3077, h=10, bore=12)',
    'h = cyl(0.014, 0.008, at=(0,0,0.009))',
    'b = union(a, h)',
    'The tool writes a .glb and a .png preview; report those paths. OpenSCAD or .scad files are not a deliverable.',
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
