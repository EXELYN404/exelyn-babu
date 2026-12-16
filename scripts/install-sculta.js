#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const VERSION = process.env.SCULTA_VERSION || 'v0.4.7';
const DEST = path.join(__dirname, '..', 'tools', 'sculta');

function assetFor(platform, arch) {
  const a = arch === 'arm64' || arch === 'aarch64' ? 'aarch64' : 'x86_64';
  if (platform === 'linux') return { name: `sculta-linux-${a}-musl.tar.gz`, kind: 'tar' };
  if (platform === 'darwin') return { name: `sculta-macos-${a}.tar.gz`, kind: 'tar' };
  if (platform === 'win32') return { name: 'sculta-windows-x86_64.zip', kind: 'zip' };
  throw new Error(`Unsupported platform: ${platform}/${arch}`);
}

function get(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'exelyn-installer' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(get(res.headers.location));
      }
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

async function main() {
  const { name, kind } = assetFor(process.platform, process.arch);
  const base = `https://github.com/wrong-nebula/sculta/releases/download/${VERSION}`;
  fs.mkdirSync(DEST, { recursive: true });
  const archive = path.join(DEST, name);
  const shaText = (await get(`${base}/${name.replace(/\.(tar\.gz|zip)$/, '.sha256')}`)).toString();
  const expected = shaText.split(/\s+/)[0];
  const data = await get(`${base}/${name}`);
  const actual = crypto.createHash('sha256').update(data).digest('hex');
  if (actual !== expected) throw new Error(`Checksum mismatch for ${name}`);
  fs.writeFileSync(archive, data);
  if (kind === 'tar') execFileSync('tar', ['-xzf', archive, '-C', DEST], { stdio: 'inherit' });
  else execFileSync('unzip', ['-o', archive, '-d', DEST], { stdio: 'inherit' });
  fs.rmSync(archive, { force: true });
  const bin = path.join(DEST, process.platform === 'win32' ? 'sculta.exe' : 'sculta');
  if (process.platform !== 'win32') fs.chmodSync(bin, 0o755);
  const out = execFileSync(bin, ['--version']).toString().trim();
  console.log(`Sculta installed: ${bin} (${out})`);
}

main().catch((err) => {
  console.error(`Sculta install failed: ${err.message}`);
  process.exit(1);
});
