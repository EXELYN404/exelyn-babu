'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const mcp = require('../agent/mcp');

test('mcp falls back to the bundled .agents/mcp_config.json', { skip: fs.existsSync(mcp.DEFAULT_CONFIG) }, () => {
  const config = mcp.loadConfig();
  assert.equal(config.missing, false);
  assert.match(config.file, /mcp_config\.json$/);
  assert.ok(config.servers.filesystem);
  assert.ok(config.servers.git);
});
