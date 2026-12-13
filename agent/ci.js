'use strict';

const fs = require('fs');
const path = require('path');

const WORKFLOW = `name: exelyn-ci

on:
  push:
    branches: [main]
  pull_request:
  workflow_dispatch:

concurrency:
  group: exelyn-ci-\${{ github.ref }}
  cancel-in-progress: true

jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    strategy:
      fail-fast: false
      matrix:
        node-version: [20, 22]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node-version }}
          cache: npm
      - run: npm ci
      - run: npm run lint --if-present
      - run: npm test
`;

function init(workspace, options = {}) {
  const root = path.resolve(workspace || process.cwd());
  const file = path.join(root, '.github', 'workflows', 'exelyn.yml');
  if (fs.existsSync(file) && !options.force) {
    return { ok: true, file, created: false, message: 'workflow already exists. Pakai force for menimpa.' };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, WORKFLOW);
  return { ok: true, file, created: true };
}

function status(workspace) {
  const file = path.join(path.resolve(workspace || process.cwd()), '.github', 'workflows', 'exelyn.yml');
  return { file, exists: fs.existsSync(file) };
}

module.exports = { WORKFLOW, init, status };
