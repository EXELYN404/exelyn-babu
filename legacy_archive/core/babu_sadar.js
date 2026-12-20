'use strict';

const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const VERSION_FILE = path.join(PROJECT_ROOT, '.version');
const MEMORY_DIR = path.join(PROJECT_ROOT, 'memory');

function getVersion() {
  try {
    return fs.readFileSync(VERSION_FILE, 'utf8').trim();
  } catch {
    return 'unknown';
  }
}

function getProvider() {
  if (process.env.AI_PROVIDER) return process.env.AI_PROVIDER;
  try {
    const envPath = path.join(PROJECT_ROOT, '.env');
    const env = fs.readFileSync(envPath, 'utf8');
    const match = env.match(/AI_PROVIDER=(\w+)/);
    return match ? match[1] : 'unknown';
  } catch {
    return 'unknown';
  }
}

function getMemoryType() {
  if (fs.existsSync(path.join(MEMORY_DIR, 'babu_mind.db'))) return 'SQLite';
  if (fs.existsSync(path.join(MEMORY_DIR, 'babu_mind.json'))) return 'JSON';
  return 'filesystem';
}

function getMemoryStats() {
  try {
    const mem = require('./babu_mind');
    const stats = mem.stats ? mem.stats() : {};
    return {
      memories: stats.memories || 0,
      beliefs: stats.beliefs || 0,
      conversations: stats.conversations || 0,
    };
  } catch {
    return { memories: 0, beliefs: 0, conversations: 0 };
  }
}

function getUptime() {
  try {
    const logPath = path.join(PROJECT_ROOT, 'logs', 'exelyn-babu.log');
    if (fs.existsSync(logPath)) {
      const stat = fs.statSync(logPath);
      const hours = (Date.now() - stat.mtime) / 3600000;
      if (hours < 1) return 'new start';
      if (hours < 24) return `${Math.floor(hours)} hour`;
      return `${Math.floor(hours / 24)} day`;
    }
  } catch {}
  return 'unknown';
}

function getCrewAgents() {
  const crewDir = path.join(PROJECT_ROOT, 'agent', 'crew');
  if (!fs.existsSync(crewDir)) return [];
  try {
    return fs
      .readdirSync(crewDir)
      .filter((f) => f.endsWith('Agent.js'))
      .map((f) => f.replace('Agent.js', ''));
  } catch {
    return [];
  }
}

function answer(question) {
  try {
    const live = require('../agent/self_model').answer(question);
    if (live) return live;
  } catch {}
  const q = String(question || '').toLowerCase();
  const info = {
    version: getVersion(),
    provider: getProvider(),
    memoryType: getMemoryType(),
    memoryStats: getMemoryStats(),
    uptime: getUptime(),
    crews: getCrewAgents(),
    projectRoot: PROJECT_ROOT,
  };

  // Keyword detection — this is PARSING, not a TEMPLATE.
  // Results are generated dynamically from real data.

  if (q.includes('versi') || q.includes('version')) {
    return `Exelyn Babu (Exelyn Agent) version ${info.version}, created by EXELYN404.`;
  }

  if (
    q.includes('siapa') ||
    q.includes('nama') ||
    q.includes('kamu ai') ||
    q.includes('lu ai') ||
    (q.includes('exelyn') && (q.includes('babu') || q.includes('agent')))
  ) {
    return 'I am Exelyn Babu (Exelyn Agent), a multi-crew AI agent by EXELYN404 that runs in Termux and on desktop.';
  }

  if (/\b(provider|model|ai)\b/i.test(q)) {
    return `provider active: ${info.provider}.`;
  }

  if (q.includes('memory') || q.includes('ingatan')) {
    return `memory: ${info.memoryType} — ${info.memoryStats.memories} memories, ${info.memoryStats.beliefs} beliefs.`;
  }

  if (q.includes('tim') || q.includes('crew') || q.includes('agent')) {
    if (info.crews.length === 0) return 'No crew agents detected.';
    return `Crew: ${info.crews.join(', ')}.`;
  }

  if (
    q.includes('can apa') ||
    q.includes('kemampuan') ||
    q.includes('fitur')
  ) {
    return `I can chat, search the web, create scripts, debug code, read files, manage tasks, and keep long-term memory (${info.memoryType}).`;
  }

  if (q.includes('uptime') || q.includes('old jalan')) {
    return `uptime: ${info.uptime}.`;
  }

  // If nothing matches, return null so the LLM can answer
  return null;
}

module.exports = {
  answer,
  getVersion,
  getProvider,
  getMemoryType,
  getMemoryStats,
  getCrewAgents,
};
