'use strict';

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

function matchesType(value, expected) {
  const actual = typeOf(value);
  if (expected === 'number') return actual === 'number' || actual === 'integer';
  if (expected === 'integer') return actual === 'integer';
  return actual === expected;
}

function validate(value, schema, path = '$') {
  if (!schema || typeof schema !== 'object') return [];
  const errors = [];
  if (schema.nullable === true && value === null) return errors;
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => matchesType(value, type))) {
      errors.push(`${path}: expected ${types.join('|')}, got ${typeOf(value)}`);
      return errors;
    }
  }
  if (schema.const !== undefined && JSON.stringify(value) !== JSON.stringify(schema.const)) {
    errors.push(`${path}: must equal ${JSON.stringify(schema.const)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => JSON.stringify(item) === JSON.stringify(value))) {
    errors.push(`${path}: must be one of ${schema.enum.map((item) => JSON.stringify(item)).join(', ')}`);
  }
  if (typeof value === 'string') {
    if (schema.minLength != null && value.length < schema.minLength) errors.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength != null && value.length > schema.maxLength) errors.push(`${path}: longer than ${schema.maxLength}`);
    if (schema.pattern) {
      try {
        if (!new RegExp(schema.pattern).test(value)) errors.push(`${path}: does not match ${schema.pattern}`);
      } catch {}
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum != null && value < schema.minimum) errors.push(`${path}: below minimum ${schema.minimum}`);
    if (schema.maximum != null && value > schema.maximum) errors.push(`${path}: above maximum ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) errors.push(`${path}: fewer than ${schema.minItems} items`);
    if (schema.maxItems != null && value.length > schema.maxItems) errors.push(`${path}: more than ${schema.maxItems} items`);
    if (schema.items) value.forEach((item, index) => errors.push(...validate(item, schema.items, `${path}[${index}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`${path}.${key}: required`);
    }
    const properties = schema.properties || {};
    for (const [key, child] of Object.entries(properties)) {
      if (key in value) errors.push(...validate(value[key], child, `${path}.${key}`));
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in properties)) errors.push(`${path}.${key}: additional property is not allowed`);
      }
    }
  }
  if (Array.isArray(schema.allOf)) {
    for (const child of schema.allOf) errors.push(...validate(value, child, path));
  }
  if (Array.isArray(schema.anyOf)) {
    const results = schema.anyOf.map((child) => validate(value, child, path));
    if (!results.some((item) => item.length === 0)) errors.push(`${path}: does not match anyOf`);
  }
  if (Array.isArray(schema.oneOf)) {
    const matches = schema.oneOf.map((child) => validate(value, child, path)).filter((item) => item.length === 0).length;
    if (matches !== 1) errors.push(`${path}: must match exactly one oneOf branch`);
  }
  return errors;
}

function extract(text) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw) throw new Error('empty output');
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    return JSON.parse(candidate);
  } catch {
    const starts = [candidate.indexOf('{'), candidate.indexOf('[')].filter((index) => index >= 0);
    if (!starts.length) throw new Error('no JSON object or array found');
    const start = Math.min(...starts);
    const open = candidate[start];
    const close = open === '{' ? '}' : ']';
    const end = candidate.lastIndexOf(close);
    if (end <= start) throw new Error('unbalanced JSON');
    return JSON.parse(candidate.slice(start, end + 1));
  }
}

function coerce(text, schema) {
  let value;
  try {
    value = typeof text === 'string' ? extract(text) : text;
  } catch (err) {
    return { ok: false, value: null, errors: [`$: ${err.message}`] };
  }
  const errors = validate(value, schema);
  return { ok: errors.length === 0, value, errors };
}

function formatErrors(errors = []) {
  return errors.slice(0, 20).join('; ');
}

function tool(args = {}) {
  const schema = typeof args.schema === 'string' ? JSON.parse(args.schema) : args.schema;
  if (!schema || typeof schema !== 'object') throw new Error('schema is required.');
  const text = args.text ?? args.value ?? args.output ?? '';
  return JSON.stringify(coerce(text, schema), null, 2);
}

module.exports = { typeOf, matchesType, validate, extract, coerce, formatErrors, tool };
