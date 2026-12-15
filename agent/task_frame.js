'use strict';

const web = require('./web_quality');
const workspaceState = require('./workspace_state');

const CODING = /\b(?:kode|code|implement|implementasi|fitur|feature|bug|error|refactor|test|tes|repo|project|proyek|file|fungsi|function|class|api|database|migrasi|migrate|build|compile|deploy)\b/i;
const RESEARCH = /\b(?:riset|research|cari|cari tahu|bandingkan|compare|analisis|analysis|sumber|source|berita|news|paper|jurnal)\b/i;
const SIMPLE = /^(?:halo|hai|hi|hello|hey|pagi|siang|sore|malam|apa kabar|terima kasih|thanks|makasih|ok|siap|siapa kamu|kamu siapa|bisa apa)\b/i;

const SURFACES = [
  { id: 'monitor', pattern: /\b(?:dashboard|monitor|observability|analytics|metrics|status page|admin panel|table|tabel)\b/i, label: 'Monitor', rule: 'density and glanceability, not marketing hero' },
  { id: 'operate', pattern: /\b(?:console|admin|inbox|queue|workflow|operate|crud|manage|kelola)\b/i, label: 'Operate', rule: 'actions and selection state dominate' },
  { id: 'compare', pattern: /\b(?:pricing|harga|plan|compare|bandingkan|spec|fitur)\b/i, label: 'Compare', rule: 'aligned columns, one primary differentiator' },
  { id: 'configure', pattern: /\b(?:settings|pengaturan|form|wizard|onboarding|profile|profil)\b/i, label: 'Configure', rule: 'progressive disclosure and save/validation state' },
  { id: 'explore', pattern: /\b(?:gallery|galeri|catalog|katalog|search|cari|filter|explore|jelajah)\b/i, label: 'Explore', rule: 'filters, result grid, and peek/zoom' },
  { id: 'command', pattern: /\b(?:command|palette|inspector|editor|terminal|keyboard|shortcut)\b/i, label: 'command / Inspect', rule: 'speed and focus on one object' },
  { id: 'decide', pattern: /\b(?:landing|marketing|company|portfolio|hero|promo|product page|halaman produk|website|company profile)\b/i, label: 'Decide / Learn', rule: 'one idea per section; hero only for this surface' },
];

function surfaceFor(input) {
  const text = String(input || '');
  return SURFACES.find((item) => item.pattern.test(text)) || { id: 'operate', label: 'Operate', rule: 'start from the user’s primary job, not decoration' };
}

function complexityFor(input) {
  const text = String(input || '');
  const words = text.split(/\s+/).filter(Boolean).length;
  if (web.isWebBuildTask(text)) return words > 40 ? 'high' : 'medium';
  if (/\b(?:seluruh|semua|multi.file|arsitektur|migrasi|refactor|research|riset|bandingkan)\b/i.test(text)) return 'high';
  if (words <= 12 && !CODING.test(text)) return 'low';
  return 'medium';
}

function constraintsFor(input, ctx = {}) {
  const text = String(input || '');
  const out = [];
  if (web.isWebTask(text)) {
    out.push('Preserve the existing stack and components; read entry points, tokens, and components before writing.');
    out.push('Surface first: choose one archetype before choosing color or typography.');
    out.push('responsive at 390, 768, and 1440 px; no horizontal overflow.');
    out.push('WCAG 2.2 AA: alt text, labels, accessible button names, focus-visible, contrast, reduced motion.');
    out.push('security: no client-side secrets, unsanitized raw HTML, or eval.');
    out.push('Real states: loading, empty, error, disabled, focus, and mobile.');
    out.push('Anti-slop: no default purple/blue gradients, emoji icons, placeholders, fake metrics, or card-in-card.');
  }
  if (/\b(?:jangan|tanpa|without|no)\b/i.test(text)) out.push('Honor explicit user prohibitions; do not add features the user did not request.');
  if (ctx.workingMemory?.goal && ctx.workingMemory.continuation) out.push(`Continue the artifact: ${String(ctx.workingMemory.goal).slice(0, 220)}`);
  return out;
}


const REQUIREMENT_CUE = /\b(?:harus|wajib|pastikan|jangan|tanpa|hanya|minimal|maksimal|maks|min|must|should|ensure|make sure|required|only|at least|at most|no more than|without|don't|do not)\b/i;
const REQUIREMENT_ACTION = /\b(?:gunakan|use|pakai|tambahkan|add|buat|create|ubah|change|hapus|remove|pertahankan|keep|jalankan|run|uji|test|validasi|validate|dukung|support|implementasikan|implement|tampilkan|show|sertakan|include|pisahkan|separate|jangan|do not|tanpa|without)\b/i;

function cleanRequirement(value) {
  return String(value || '')
    .replace(/^[\s>*#\-\u2022]+/, '')
    .replace(/^\d+[.)]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

function extractRequirements(input) {
  const text = String(input || '');
  if (!text.trim()) return [];
  const chunks = text.split(/\n+|(?<=[.!?;])\s+/);
  const found = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const original = chunks[index];
    const line = cleanRequirement(original);
    if (line.length < 8 || line.length > 260) continue;
    const bullet = /^\s*(?:[-*•]|\d+[.)])\s+/.test(original);
    const cue = REQUIREMENT_CUE.test(line);
    const action = REQUIREMENT_ACTION.test(line);
    if (!cue && !bullet && !(action && index > 0)) continue;
    if (/^(?:apa|apakah|bagaimana|gimana|kenapa|mengapa|siapa|mana|kapan|berapa|what|how|why|who|when|where|which)\b/i.test(line) && !cue) continue;
    if (!found.some((item) => item.toLowerCase() === line.toLowerCase())) found.push(line);
    if (found.length >= 6) break;
  }
  return found;
}

function mergeAcceptance(specific, generic) {
  const merged = [];
  for (const item of [...specific, ...generic]) {
    const value = String(item || '').trim();
    if (value && !merged.some((existing) => existing.toLowerCase() === value.toLowerCase())) merged.push(value);
  }
  return merged.slice(0, 10);
}

function acceptanceFor(input, ctx = {}) {
  const text = String(input || '');
  const specific = extractRequirements(text);
  if (workspaceState.isQuestionRequest(ctx.questionInput || text)) {
    return mergeAcceptance(specific, ['The answer is direct, evidence-based, and does not invent tool results.', 'No files are changed unless the user explicitly asks for a change.']);
  }
  if (ctx.creationMode) {
    const creation = [
      'The new project structure is created at the requested target, not in an unrelated folder.',
      'The entry point or main file contains a real implementation, not an empty file.',
      'Verification is run (syntax check, test, build, or smoke run) and its result is reported.',
      'No placeholder file or todo replaces a requested feature.',
    ];
    if (web.isWebBuildTask(text)) {
      creation.push('Source passes web_audit with no high findings.');
      creation.push('Render is verified at 390/768/1440 px with no horizontal overflow.');
    }
    return mergeAcceptance(specific, creation);
  }
  if (web.isWebBuildTask(text)) {
    return mergeAcceptance(specific, [
      'Source passes web_audit with no high findings.',
      'Render is verified at 390/768/1440 px with no horizontal overflow.',
      'No console errors, unnamed controls, unlabeled inputs, or text contrast below 4.5:1.',
      'security check: no client-side secrets, unsanitized raw HTML, or eval.',
      'Loading, empty, error, and disabled states are present, and keyboard focus is visible.',
      'The final report names changed files and real verification results.',
    ]);
  }
  if (CODING.test(text)) {
    return mergeAcceptance(specific, [
      'Changes are in relevant files and do not break existing behavior.',
      'Real verification is run (test, syntax, build, or script) and its result is reported.',
    ]);
  }
  if (RESEARCH.test(text)) {
    return mergeAcceptance(specific, [
      'Factual claims have sources that were actually opened.',
      'Facts, inferences, and uncertainty are separated.',
    ]);
  }
  return mergeAcceptance(specific, ['The answer is direct, concise, and does not invent tool results.']);
}

function analyze(input, ctx = {}) {
  const text = String(input || '').trim();
  const webTask = web.isWebTask(text);
  const build = web.isWebBuildTask(text);
  const surface = webTask ? surfaceFor(text) : null;
  const questionOnly = web.isQuestionOnly(text) || workspaceState.isQuestionRequest(ctx.questionInput || text);
  const kind = questionOnly ? (webTask ? 'web-question' : 'question') : webTask ? 'web-build' : CODING.test(text) ? 'coding' : RESEARCH.test(text) ? 'research' : SIMPLE.test(text) ? 'chat' : 'general';
  const stack = webTask ? web.detectStack(ctx.workspace || process.cwd()) : null;
  return {
    kind,
    creation: Boolean(ctx.creationMode),
    target: ctx.creationTarget || null,
    web: webTask,
    webBuild: build,
    surface,
    stack,
    complexity: complexityFor(text),
    constraints: constraintsFor(text, ctx),
    acceptance: acceptanceFor(text, ctx),
    question: questionOnly,
  };
}

function render(frame) {
  if (!frame) return '';
  const lines = ['## TASK FRAME'];
  lines.push(`Kind: ${frame.kind}${frame.creation ? ' · NEW PROJECT' : ''}${frame.complexity ? ` · complexity ${frame.complexity}` : ''}`);
  if (frame.target) lines.push(`target: ${frame.target}`);
  if (frame.surface) lines.push(`Surface: ${frame.surface.label} — ${frame.surface.rule}`);
  if (frame.stack) lines.push(`Stack: ${frame.stack.frameworks.length ? frame.stack.frameworks.join(' · ') : 'not detected'}`);
  if (frame.constraints?.length) {
    lines.push('Constraints:');
    for (const item of frame.constraints.slice(0, 10)) lines.push(`- ${item}`);
  }
  if (frame.acceptance?.length) {
    lines.push('Acceptance criteria:');
    for (const item of frame.acceptance.slice(0, 8)) lines.push(`- ${item}`);
  }
  lines.push('Reasoning rules: state relevant assumptions, check tool evidence before concluding, and do not overwrite older context with an unsupported summary.');
  return lines.join('\n');
}

module.exports = { analyze, render, surfaceFor, complexityFor, acceptanceFor, constraintsFor, extractRequirements };
