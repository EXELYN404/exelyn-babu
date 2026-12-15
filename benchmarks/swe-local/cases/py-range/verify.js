'use strict';
const { spawnSync } = require('node:child_process');
const code = String.raw`
from range import parse_range
assert parse_range('1-3,5') == [1, 2, 3, 5]
assert parse_range('') == []
assert parse_range('1-3,2-5') == [1, 2, 3, 4, 5]
assert parse_range('1-5/2') == [1, 3, 5]
assert parse_range('-3--1') == [-3, -2, -1]
try:
    parse_range('5-3')
    raise AssertionError('descending did not raise')
except ValueError:
    pass
try:
    parse_range('1001')
    raise AssertionError('out of bounds did not raise')
except ValueError:
    pass
print('HIDDEN PASS: py-range')
`;
const result = spawnSync(process.env.EXELYN_PYTHON || 'python3', ['-c', code], {
  cwd: __dirname,
  encoding: 'utf8',
  timeout: 20000,
  env: { ...process.env },
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exit(result.status === 0 ? 0 : 1);
