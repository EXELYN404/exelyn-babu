'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const version = `v${require('../package.json').version}`;
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('README exposes the stable latest installer and the current pinned installer', () => {
  const readme = read('README.md');
  assert.ok(readme.includes('releases/latest/download/install.sh'));
  assert.ok(readme.includes(`releases/download/${version}/install-${version}.sh`));
  assert.ok(readme.includes('## Update'));
  const update = readme.split('## Update')[1].split('## Uninstall')[0];
  assert.match(update, /releases\/latest\/download\/install\.sh/);
  assert.match(update, new RegExp(`releases/download/${version}/install-${version}\\.sh`));
  assert.match(update, /npm run update/);
});

test('installer default and .version match package.json', () => {
  assert.ok(read('scripts/install.sh').includes(`VERSION="\${EXELYN_VERSION:-${version}}"`));
  assert.equal(read('.version').trim(), version);
});

test('release build syncs docs and publishes the stable installer alias', () => {
  const build = read('scripts/build-release.sh');
  assert.ok(build.includes('sync-release-docs.js'));
  assert.ok(build.includes('"$DIST/install.sh"'));
});
