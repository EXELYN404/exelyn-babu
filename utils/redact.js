'use strict';

const REDACTED = '[REDACTED]';

const SECRET_ENV_KEYS = [
  'NVIDIA_API_KEY',
  'GROQ_API_KEY',
  'OPENROUTER_API_KEY',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'TELEGRAM_BOT_TOKEN',
  'TWILIO_AUTH_TOKEN',
];

const SECRET_PATTERNS = [
  /\bnvapi-[A-Za-z0-9_-]+\b/g,
  /\bgsk_[A-Za-z0-9_-]{12,}\b/g,
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\b\d{7,12}:[A-Za-z0-9_-]{30,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

function stringify(value) {
  if (value instanceof Error) return value.stack || value.message;
  if (typeof value === 'object' && value !== null) {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function redactSecrets(value) {
  if (value == null) return value;
  let text = stringify(value);

  for (const key of SECRET_ENV_KEYS) {
    const secret = process.env[key];
    if (secret && secret.length >= 8) text = text.split(secret).join(REDACTED);
  }

  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, REDACTED);
  return text;
}

function safeErrorMessage(error) {
  return redactSecrets(error && error.message ? error.message : error);
}

function safeError(error) {
  const message = safeErrorMessage(error);
  const safe = new Error(message);
  if (error && error.code) safe.code = error.code;
  if (error && error.statusCode) safe.statusCode = error.statusCode;
  return safe;
}

module.exports = { redactSecrets, safeErrorMessage, safeError, REDACTED };
