'use strict';

const MODEL_TOOL = 'sculta_model';
const REFERENCE_TOOL = 'model_reference';
const CREATE = /\b(?:buat|buatkan|bikin|bikinin|modelkan|create|make|generate|design|desain|render|cetak|print)\b/i;
const THREED = /(?:\b3d\b|3-d\b|\.glb\b|\.stl\b|\bmesh\b|\bcetak 3d\b|\bprintable\b|roda gigi|spur gear|\bgear\b)/i;
const UI_CONTEXT = /\b(?:viewport|three\.js|webgl|shader|hud|mascot|canvas|scene|css|button|panel)\b/i;
const READ_ONLY = new Set([
  'read_file', 'list_files', 'search_files', 'file_info', 'tree',
  'tool_search', 'tool_describe', 'capability_list', 'ask_oracle',
  'toolset_list', 'toolset_enable', 'tools_list', 'help', 'clarify',
  'todo_read', 'todo_write', 'memory_search', 'memory_read', 'memory_save',
  'skill_view', 'skill_list', 'skill_save', 'invoke_skill',
  'web_search', 'fetch_url', 'web_fetch', 'open_page', 'vision_describe',
]);
const RESEARCH = new Set(['web_search', 'fetch_url', 'vision_describe', 'model_reference']);
const STAGE_TOOLS = {
  reference: new Set([...READ_ONLY, ...RESEARCH]),
  build: new Set([MODEL_TOOL, REFERENCE_TOOL, 'invoke_skill', 'skill_view', 'read_file', 'todo_read', 'todo_write', 'ask_oracle', 'clarify']),
  verify: new Set([MODEL_TOOL, REFERENCE_TOOL, 'invoke_skill', 'skill_view', 'read_file', 'todo_read', 'todo_write', 'ask_oracle', 'clarify']),
};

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
  if (!is3DModelRequest(state)) return false;
  if (Array.isArray(ctx.tools) && !ctx.tools.includes(MODEL_TOOL) && !state.reference) return false;
  return true;
}

function recorded(state = {}) {
  // A reference restored from an earlier turn belongs to that turn's object.
  if (state.reference && (!state.referenceInput || state.referenceInput === state.input)) return state.reference;
  try {
    const references = require('./model_reference');
    const request = String(state.input || state.request || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    for (const entry of references.list()) {
      const key = String(entry.object || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (key && request.includes(key)) return references.get(entry.object);
    }
    return null;
  } catch {
    return null;
  }
}

function stageOf(state = {}) {
  const reference = recorded(state);
  if (!reference) return 'reference';
  if (!state.reference) {
    state.reference = reference;
    state.referenceInput = state.input;
  }
  if (!state.scultaUsed) return 'build';
  return 'verify';
}

function message(stage, name) {
  if (stage === 'reference') {
    return [
      `3D MODEL REQUEST: ${name} is blocked until the object reference exists.`,
      'Identify the exact object (brand, model, generation), then get its real data: web_search for official specs, fetch_url to read the page, or the numbers/photos the user gave.',
      'If the request is generic and names no exact product, do not search for one: choose one clear design assumption, use estimated mm dimensions, and save it with source="model".',
      `Save it with ${REFERENCE_TOOL} action=save: overall size in mm, one entry per part (name, size, pos, material), colors, features, sources.`,
      'Do not write files, run shell commands, or start modeling before that spec exists.',
    ].join('\n');
  }
  if (stage === 'build') {
    return [
      `3D MODEL REQUEST: ${name} is blocked. The reference is saved, so the next step is the build.`,
      `Call ${MODEL_TOOL} with Sculta-Pipe code that exports one part per reference part, using the exact reference names and sizes, in mm.`,
      'Read the returned verify block: it compares the build with the reference.',
    ].join('\n');
  }
  return [
    `3D MODEL REQUEST: ${name} is blocked while the build does not match the reference.`,
    'Only sculta_model (rebuild), model_reference (correct a wrong spec), or skill reading are allowed now.',
    'Fix the parts listed in verify.mismatches, or fix the reference if the spec itself was wrong, then rebuild.',
  ].join('\n');
}

function check(state = {}, ctx = {}, name = '') {
  if (!appliesTo(state, ctx)) return null;
  const stage = stageOf(state);
  if (STAGE_TOOLS[stage].has(name)) return null;
  return message(stage, name);
}

function note(state, name) {
  if (!state) return;
  if (name === MODEL_TOOL) state.scultaAttempt = Number(state.scultaAttempt || 0) + 1;
}

module.exports = {
  resolveReference: recorded, MODEL_TOOL, REFERENCE_TOOL, is3DModelRequest, appliesTo, stageOf, check, note, STAGE_TOOLS };
