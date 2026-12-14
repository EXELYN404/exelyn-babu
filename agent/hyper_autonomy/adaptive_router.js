'use strict';

const HIGH_RISK = /\b(?:refactor|refactoring|rewrite|redesign|migrat(?:e|ion)|schema|database|db\b|architecture|core|auth|security|permission|payment|production|deploy|rollback|delete|remove|rename|multi[- ]file|seluruh|semua file|arsitektur|hapus|migrasi|skema)\b/i;
const CAPABILITY_GAP = /\b(?:butuh|need|requires?|missing|tidak ada|belum ada)\s+(?:tool|alat|api|mcp|a2a|agent|service|data)|mcp|a2a|integrat(?:e|ion)|connect(?:or)?|external\s+api|endpoint\s+eksternal/i;
const LIGHT_QUESTION = /^(?:apa|what|who|siapa|kapan|when|dimana|where|mengapa|why|bagaimana|how|jelaskan|explain|status|cek|check|list|daftar|tampilkan|show)\b/i;
const CODE_ACTION = /\b(?:buat|bikin|create|add|implement|fix|perbaiki|ubah|update|edit|write|tulis|hapus|delete|refactor|migrate|test|deploy|jalankan|run|install|build)\b/i;

const DOMAIN_PATTERNS = {
  backend: /\b(?:backend|server|api|endpoint|route|controller|service|worker|queue|cron|database|schema|migration|sql|auth|session|node|express|fastify|python|go)\b/i,
  frontend: /\b(?:frontend|front-end|ui|ux|react|next|vue|svelte|css|tailwind|component|page|layout|design|browser|accessibility)\b/i,
  security: /\b(?:security|secure|vulnerab|audit|secret|token|permission|auth|encrypt|injection|xss|csrf|sandbox)\b/i,
  data: /\b(?:data|dataset|etl|pipeline|analytics|report|laporan|metric|schema|migration|sql)\b/i,
  testing: /\b(?:test|testing|qa|coverage|regression|unit|integration|e2e)\b/i,
  docs: /\b(?:docs?|documentation|readme|openapi|swagger|guide|tutorial)\b/i,
};

function domainsFor(text) {
  return Object.entries(DOMAIN_PATTERNS)
    .filter(([, pattern]) => pattern.test(text))
    .map(([name]) => name);
}

function fileMentions(text) {
  return (String(text || '').match(/\.(?:js|jsx|ts|tsx|py|go|rs|java|php|rb|sh|md|json|ya?ml|sql|css|html)\b/gi) || []).length;
}

function estimateComplexity(text, domains, files) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
  let score = Math.min(0.35, words / 240);
  score += Math.min(0.25, domains.length * 0.08);
  score += Math.min(0.25, files * 0.05);
  if (HIGH_RISK.test(text)) score += 0.2;
  if (CAPABILITY_GAP.test(text)) score += 0.1;
  return Math.round(Math.min(1, score) * 100) / 100;
}

function classify(input, ctx = {}) {
  const text = String(input || '').trim();
  const files = fileMentions(text);
  const domains = domainsFor(text);
  const highRisk = HIGH_RISK.test(text) || files >= 2 || ctx.risk === 'high';
  const capabilityGap = CAPABILITY_GAP.test(text);
  const codeAction = CODE_ACTION.test(text);
  const question = LIGHT_QUESTION.test(text) || /\?\s*$/.test(text);
  const light = !codeAction && !highRisk && !capabilityGap && domains.length < 2 && (question || text.length < 220);
  const complexity = estimateComplexity(text, domains, files);
  const risk = highRisk ? 'high' : (domains.length >= 2 || complexity >= 0.55 ? 'medium' : 'low');

  let mode = 'direct';
  if (capabilityGap) mode = 'a2a';
  else if (highRisk) mode = 'shadow';
  else if (domains.length >= 2) mode = 'swarm';
  else if (light) mode = 'fast';

  const engines = [];
  if (highRisk) engines.push('shadow');
  if (domains.length >= 2) engines.push('swarm');
  if (capabilityGap) engines.push('a2a');
  if (light) engines.push('ambient');
  if (!engines.length) engines.push('direct');

  const reason = capabilityGap
    ? 'capability gap signal detected'
    : highRisk
      ? 'high-risk or multi-file change detected'
      : domains.length >= 2
        ? `multi-domain task: ${domains.join(' + ')}`
        : light
          ? 'lightweight request can use ambient context'
          : 'single-domain execution';

  return {
    mode,
    risk,
    complexity,
    domains,
    files,
    highRisk,
    capabilityGap,
    light,
    codeAction,
    engines,
    reason,
  };
}

function route(input, ctx = {}) {
  const started = process.hrtime.bigint();
  const decision = classify(input, ctx);
  const latencyMs = Number(process.hrtime.bigint() - started) / 1e6;
  return {
    ...decision,
    latencyMs: Math.round(latencyMs * 1000) / 1000,
    budget: {
      maxShadows: decision.highRisk ? 3 : 0,
      maxAgents: decision.domains.length >= 2 ? Math.min(4, decision.domains.length + 1) : 0,
      maxTokens: decision.highRisk ? 12000 : (decision.domains.length >= 2 ? 8000 : 2000),
      timeoutMs: decision.highRisk ? 180000 : 60000,
    },
    at: new Date().toISOString(),
  };
}

module.exports = { route, classify, domainsFor, HIGH_RISK, CAPABILITY_GAP };
