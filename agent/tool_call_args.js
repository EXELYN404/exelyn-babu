'use strict';

function stripFences(text) {
  return String(text || '')
    .trim()
    .replace(/^```(?:json|javascript|js)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function firstObject(text) {
  const start = text.indexOf('{');
  if (start === -1) return '';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return '';
}

function repairJson(text) {
  return String(text || '')
    .replace(/,\s*([}\]])/g, '$1')
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/:\s*True\b/g, ': true')
    .replace(/:\s*False\b/g, ': false')
    .replace(/:\s*None\b/g, ': null');
}

function parse(raw) {
  if (raw == null) return { ok: true, args: {}, repaired: false };
  if (typeof raw === 'object' && !Array.isArray(raw)) return { ok: true, args: raw, repaired: false };
  const text = stripFences(raw);
  if (!text) return { ok: true, args: {}, repaired: false };
  const candidates = [text];
  const object = firstObject(text);
  if (object && object !== text) candidates.push(object);
  let lastError;
  for (const candidate of candidates) {
    for (const value of [candidate, repairJson(candidate)]) {
      try {
        const parsed = JSON.parse(value);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          lastError = new Error('tool arguments must be a JSON object.');
          continue;
        }
        return { ok: true, args: parsed, repaired: value !== candidate };
      } catch (err) {
        lastError = err;
      }
    }
  }
  return { ok: false, args: {}, error: lastError?.message || 'JSON invalid', raw: text.slice(0, 400) };
}

function validate(name, args, tools) {
  const normalized = tools.normalizeToolArgs(name, args || {});
  const tool = tools.get(name);
  if (!tool) return { ok: false, args: normalized, error: `tool "${name}" unknown.` };
  const missing = tools.requiredArgs(name).filter((key) => {
    if (name === 'run_command' && key === 'command' && normalized.path && normalized.content) return false;
    return normalized[key] === undefined || normalized[key] === null || normalized[key] === '';
  });
  if (missing.length) {
    return { ok: false, args: normalized, error: `missing required arguments for ${name}: ${missing.join(', ')}.` };
  }
  return { ok: true, args: normalized, error: '' };
}

function parseAndValidate(raw, name, tools) {
  const parsed = parse(raw);
  if (!parsed.ok) return parsed;
  const checked = validate(name, parsed.args, tools);
  return { ...checked, repaired: parsed.repaired };
}

function repairMessage(name, error) {
  if ((name === 'write_file' || name === 'append_file' || name === 'prepend_file') && /content/i.test(String(error))) {
    return `error: tool arguments for ${name} are invalid: ${error}\nThe content is missing or empty. Send the complete content in args.content. For a large file, write a smaller complete chunk first, then use append_file for the next chunk. Do not send a partial tool call.`;
  }
  return `error: tool arguments for ${name} are invalid: ${error}\nFix the arguments into one valid JSON object that matches the tool schema, then call the tool again. Do not send markdown or text outside JSON.`;
}

module.exports = { stripFences, firstObject, repairJson, parse, validate, parseAndValidate, repairMessage };
