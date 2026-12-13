'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PREFIX = 'enc:v1:';
const KEY_BYTES = 32;

function keyFile() {
  if (process.env.EXELYN_VAULT_KEY_FILE) return process.env.EXELYN_VAULT_KEY_FILE;
  const home = process.env.EXELYN_HOME || path.join(require('os').homedir(), '.exelyn');
  return path.join(home, 'vault.key');
}

function loadKey() {
  const configured = String(process.env.EXELYN_VAULT_KEY || '').trim();
  if (configured) {
    const decoded = Buffer.from(configured, 'base64');
    if (decoded.length !== KEY_BYTES) throw new Error('EXELYN_VAULT_KEY must be 32 bytes encoded as base64.');
    return decoded;
  }
  const file = keyFile();
  try {
    const raw = fs.readFileSync(file);
    if (raw.length === KEY_BYTES) return raw;
    throw new Error(`Vault key at ${file} must be exactly ${KEY_BYTES} bytes.`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const generated = crypto.randomBytes(KEY_BYTES);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, generated, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch {}
  return generated;
}

function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

function encrypt(value) {
  if (value == null || value === '') return value;
  if (isEncrypted(value)) return value;
  const key = loadKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

function decrypt(value) {
  if (!isEncrypted(value)) return value;
  const parts = value.slice(PREFIX.length).split(':');
  if (parts.length !== 3) return '';
  try {
    const key = loadKey();
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

module.exports = { PREFIX, keyFile, isEncrypted, encrypt, decrypt };
