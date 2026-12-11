'use strict';

const provider = require('../../provider/router');
const fileTool = require('../../tools/file');
const path = require('path');
const { withIdentity } = require('../system_prompt');

const PROJECT_ROOT = path.resolve(__dirname, '../../');
const PROTECTED = [
  'main.js',
  'orchestrator.js',
  'package.json',
  '.env',
  'README.md',
];

async function run(ctx) {
  // Ambil output planner dari history kalau ada
  const plannerOutput = ctx.agentHistory
    ? ctx.agentHistory.find((h) => h.role === 'planner')?.output || ''
    : ctx.prev?.output || '';

  // Self-correction context
  const feedbackSection = ctx.checkerFeedback
    ? `\nFEEDBACK FROM THE PREVIOUS REVIEW (MUST BE FIXED):\n${ctx.checkerFeedback}\n`
    : '';
  const wantsPython = /\b(python|\.py|pip)\b/i.test(ctx.input);
  const lang = wantsPython ? 'Python' : 'Node.js';

  const planContext = plannerOutput ? `\nPLAN:\n${plannerOutput}\n` : '';

  const systemPrompt = withIdentity(`You are a senior Software Engineer specializing in ${lang}.
Your job: write code that RUNS IMMEDIATELY, is professional, and is clean.

REQUIRED:
- Use ONLY built-in modules first (fs, os, path, https, child_process, readline)
- If you MUST use an npm package, choose the most popular and stable option (axios, dotenv, nodemailer)
- Do NOT use obscure or rarely used packages
- All sensitive config must use process.env
- Use async/await, not callbacks
- Handle errors in every async operation
- Complete code, with no placeholders or TODOs

FORBIDDEN:
- Meta comments such as "this code is unnecessary" or "see another file"
- Unclear packages (os-utils, node-cpu-usage, etc.)
- Empty or unimplemented functions
- Mentioning or overwriting: main.js, orchestrator.js, package.json, .env`, { role: 'builder' });

  const userPrompt = `Create a COMPLETE ${lang} script/project for:

TASK: ${ctx.input}${planContext}${feedbackSection}

OUTPUT STRUCTURE:
For each file, use this EXACT format:
=== FILE: nama_file.js ===
[code here]
=== END FILE ===

Required files:
1. Main file (complete logic)
2. .env.example (if config is needed)
3. README.md (install and run instructions, max 20 lines)

Do not add any text outside the FILE format until all files are complete.`;

  let output;
  try {
    output = await provider.call(userPrompt, {
      role: 'builder',
      systemPrompt,
      maxTokens: 3000,
    });
  } catch (err) {
    return { ok: false, error: `Provider error: ${err.message}` };
  }

  if (!output || output.trim().length < 10) {
    return { ok: false, error: 'Builder output is empty' };
  }

  // Kalau output terpotong (tidak ada END FILE), tambahkan penutup
  if (output.includes('=== FILE:') && !output.includes('=== END')) {
    output += '\n=== END FILE ===';
  }

  // Normalisasi — hapus backtick fences
  const normalized = output
    .replace(/===\s*FILE:\s*(.+?)\s*===\n```[\w]*\n/g, '=== FILE: $1 ===\n')
    .replace(/\n```\n===/g, '\n===');

  const FILE_PATTERN =
    /===\s*FILE:\s*(.+?)\s*===\n([\s\S]+?)===\s*END(?:\s*FILE)?\s*===/g;
  const savedFiles = [];
  const savedPaths = new Set();
  let match;

  while ((match = FILE_PATTERN.exec(normalized)) !== null) {
    const rawPath = match[1].trim();
    const content = match[2].trim();

    if (PROTECTED.includes(path.basename(rawPath))) {
      console.log(`[builder] Skip protected: ${rawPath}`);
      continue;
    }

    const absPath = path.resolve(PROJECT_ROOT, rawPath);
    if (!absPath.startsWith(PROJECT_ROOT)) continue;
    if (savedPaths.has(absPath)) continue;

    try {
      savedPaths.add(absPath);
      await fileTool.write(absPath, content);
      savedFiles.push(rawPath);
      console.log(`[builder] Saved: ${rawPath}`);
    } catch (err) {
      console.error(`[builder] Gagal simpan ${rawPath}: ${err.message}`);
    }
  }

  return { ok: true, output, role: 'builder', savedFiles };
}

module.exports = { run };
