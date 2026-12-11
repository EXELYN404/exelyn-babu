'use strict';

const capabilities = require('./capabilities');
const skills = require('./skills');

const ACTION_HINTS = /\b(kamera|camera|foto|photo|gambar|image|capture|telegram|whatsapp|sms|notifikasi|notification|clipboard|baterai|battery|lokasi|location|gps|tts|suara|getar|vibrate|jadwal|schedule|browser|screenshot|kirim|send|upload|download|device|otonom|autonomy|job|kanban|batch|delegate|subagent|trajectory|cron|replay|undo|fork|budget|blackboard|benchmark|impact|memory doctor|policy)\b/i;
const RESEARCH_HINTS = /\b(riset|research|cari|search|berita|news|artikel|article|paper|dokumen|document|web|internet)\b/i;
const DATA_HINTS = /\b(database|sql|supabase|postgres|mysql|query|tabel|table|data|analytics|analisis|dashboard)\b/i;
const OPS_HINTS = /\b(deploy|deployment|docker|kubernetes|k8s|aws|gcp|azure|cloud|server|monitoring|log|logs|ci|cd|pipeline)\b/i;
const CREATOR_HINTS = /\b(desain|design|ui|ux|landing|logo|poster|video|gambar|image|dokumen|document|ppt|slide|excel|word|pdf|copywriting|marketing)\b/i;

function detectDomains(input) {
  const text = String(input || '');
  const domains = [];
  if (ACTION_HINTS.test(text)) domains.push('media', 'channel');
  if (RESEARCH_HINTS.test(text)) domains.push('research');
  if (DATA_HINTS.test(text)) domains.push('data');
  if (OPS_HINTS.test(text)) domains.push('ops');
  if (CREATOR_HINTS.test(text)) domains.push('creator');
  if (/\b(kode|code|file|repo|git|test|debug|refactor|bug|typescript|javascript|python|node|npm|api)\b/i.test(text)) domains.push('code');
  return [...new Set(domains)];
}

function profileFor(input, ctx = {}) {
  if (ctx.profile) return capabilities.profile(ctx.profile);
  const domains = detectDomains(input);
  if (domains.includes('media') || domains.includes('channel')) return capabilities.profile('full');
  if (/\b(otonom|autonomy|job|kanban|batch|delegate|subagent|trajectory|cron|replay|undo|fork|budget|blackboard|benchmark|impact|memory doctor|policy)\b/i.test(String(input || ''))) return capabilities.profile('full');
  if (ctx.freeProfile) return capabilities.profile('free');
  if (domains.includes('data')) return capabilities.profile('data');
  if (domains.includes('ops')) return capabilities.profile('ops');
  if (domains.includes('creator')) return capabilities.profile('creator');
  if (domains.includes('research')) return capabilities.profile('researcher');
  if (domains.includes('code')) return capabilities.profile('coder');
  return capabilities.profile(capabilities.activeProfile(ctx));
}

function route(input, ctx = {}) {
  if (ctx.toolRouter === false) {
    const all = require('./modern_tools').allTools();
    return {
      profile: 'disabled',
      tools: all.map((tool) => tool.name),
      skills: skills.recommend(input, 5).map((skill) => skill.slug),
      tokens: 0,
      budget: capabilities.toolBudget(ctx),
      entries: [],
      skillEntries: [],
    };
  }
  const selectedProfile = profileFor(input, ctx);
  const selected = capabilities.select(input, {
    ...ctx,
    profile: selectedProfile.id,
    toolBudget: ctx.toolBudget,
    toolTokenBudget: ctx.toolTokenBudget,
    skillLimit: ctx.skillLimit || (ctx.fast ? 3 : 5),
  });
  const explicit = Array.isArray(ctx.tools) ? ctx.tools : null;
  const tools = explicit ? [...new Set([...explicit, 'tool_search'])] : selected.tools;
  return {
    ...selected,
    profile: selectedProfile.id,
    tools,
    skillEntries: selected.skillEntries || [],
  };
}

function searchTools(query, options = {}) {
  return capabilities.search(query, {
    ...options,
    kinds: options.kinds || ['tool', 'mcp'],
    includeSkills: false,
  });
}

module.exports = { route, detectDomains, profileFor, searchTools, search: searchTools, ACTION_HINTS };
