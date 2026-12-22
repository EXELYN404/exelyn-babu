'use strict';

// NDJSON stand-in for `main.js run --json`. The ACP server passes the prompt as
// the first argument, so the stub echoes it back verbatim.

const fs = require('fs');

const prompt = process.argv[2] || '';
const mode = process.env.ACP_STUB_MODE || 'ok';
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

if (process.env.ACP_STUB_MARKER) {
  fs.appendFileSync(process.env.ACP_STUB_MARKER, `${prompt}\n`);
}

emit({ type: 'start', input: prompt });

if (mode === 'fail') {
  process.stderr.write('stub backend refused the turn\n');
  process.exit(1);
}

emit({ type: 'thinking', text: `planning: ${prompt}` });
emit({ type: 'tool_start', id: 'tool-1', tool: 'read_file', args: { path: 'src/app.js' } });
emit({ type: 'tool_result', id: 'tool-1', tool: 'read_file', ok: true, result: 'file body' });
emit({ type: 'token', text: 'streamed ' });
emit({ type: 'final', ok: true, blocked: false, output: `done: ${prompt}`, error: null });
