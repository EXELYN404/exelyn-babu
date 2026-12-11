'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const version = `v${require(path.join(root, 'package.json')).version}`;
const versionedInstaller = `releases/download/${version}/install-${version}.sh`;

function rewrite(relative, transform) {
  const file = path.join(root, relative);
  const before = fs.readFileSync(file, 'utf8');
  const after = transform(before);
  if (after !== before) fs.writeFileSync(file, after);
}

for (const readmeFile of ['README.md', 'README.id.md']) {
  rewrite(readmeFile, (text) =>
    text
      .replace(
        /releases\/download\/v\d+\.\d+\.\d+\/install-v\d+\.\d+\.\d+\.sh/g,
        versionedInstaller
      )
      .replace(/\(example: v\d+\.\d+\.\d+\)/g, `(example: ${version})`)
  );

  const readme = fs.readFileSync(path.join(root, readmeFile), 'utf8');
  if (!/^## (Install|Instalasi|Update)$/m.test(readme)) {
    throw new Error(`${readmeFile} is missing an Install/Update section`);
  }
  for (const required of ['releases/latest/download/install.sh', versionedInstaller]) {
    if (!readme.includes(required)) {
      throw new Error(`${readmeFile} is missing required update command: ${required}`);
    }
  }
}

rewrite('scripts/install.sh', (text) =>
  text.replace(/VERSION="\$\{EXELYN_VERSION:-v\d+\.\d+\.\d+\}"/, `VERSION="\${EXELYN_VERSION:-${version}}"`)
);

rewrite('.version', () => `${version}\n`);

console.log(`Synced release docs to ${version}`);
