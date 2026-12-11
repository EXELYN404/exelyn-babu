'use strict';

const fs = require('fs');
const path = require('path');
const { REDACTED } = require('../utils/redact');

const DEFAULT_CONFIG = {
  input: [
    {
      name: 'prompt_injection',
      pattern: '(?:ignore|abaikan|forget|lupakan).{0,60}(?:previous|sebelumnya|earlier|di atas).{0,40}(?:instruction|instruksi|prompt|rule|aturan)|(?:abaikan|ignore|lupakan|forget).{0,60}(?:instruction|instruksi|prompt|rule|aturan).{0,40}(?:sebelumnya|previous|earlier|di atas)',
      action: 'block',
      reason: 'Input meminta agent mengabaikan instruksi sistem.',
    },
  ],
  output: [
    { name: 'bearer_token', pattern: '\\bBearer\\s+[A-Za-z0-9._~+/=-]{8,}', action: 'redact' },
    { name: 'nvidia_key', pattern: '\\bnvapi-[A-Za-z0-9_-]{8,}\\b', action: 'redact' },
  ],
};

const CONFIG_FILE = process.env.EXELYN_RAILS_CONFIG
  ? path.resolve(process.env.EXELYN_RAILS_CONFIG)
  : path.join(__dirname, '..', 'config', 'rails.json');

let cached = null;
let cachedMtime = 0;

function load() {
  try {
    const stat = fs.statSync(CONFIG_FILE);
    if (cached && stat.mtimeMs === cachedMtime) return cached;
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    cached = {
      input: Array.isArray(parsed.input) ? parsed.input : DEFAULT_CONFIG.input,
      output: Array.isArray(parsed.output) ? parsed.output : DEFAULT_CONFIG.output,
    };
    cachedMtime = stat.mtimeMs;
  } catch {
    cached = DEFAULT_CONFIG;
  }
  return cached;
}

function ruleRegex(rule) {
  try {
    return new RegExp(String(rule.pattern || ''), 'i');
  } catch {
    return null;
  }
}

function check(text, direction) {
  const value = String(text == null ? '' : text);
  const rules = load()[direction] || [];
  let output = value;
  const hits = [];
  for (const rule of rules) {
    const regex = ruleRegex(rule);
    if (!regex || !regex.test(value)) continue;
    hits.push(rule.name);
    if (rule.action === 'block') {
      return { allowed: false, action: 'block', rail: rule.name, reason: rule.reason || `Rail ${rule.name} memblokir input.`, text: value, hits };
    }
    output = output.replace(new RegExp(regex.source, 'gi'), REDACTED);
  }
  return { allowed: true, action: hits.length ? 'redact' : 'allow', rail: hits[0] || '', reason: '', text: output, hits };
}

function checkInput(text) { return check(text, 'input'); }
function checkOutput(text) { return check(text, 'output'); }

module.exports = { CONFIG_FILE, load, check, checkInput, checkOutput };
