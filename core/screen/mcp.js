'use strict';

const PROTOCOL = '2024-11-05';
const SERVER_INFO = { name: 'exelyn-screen', version: require('../../package.json').version };

const TOOLS = [
  {
    name: 'exelyn_screen_observe',
    description: 'Observe the current EXELYN screen session: mode, status, latest change-gated frame, and recent actions.',
    inputSchema: {
      type: 'object',
      properties: { includeFrame: { type: 'boolean', description: 'Include the latest frame as a data URL.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'exelyn_screen_run',
    description: 'Run one screen instruction through the instant grammar or the planner. Returns executed actions.',
    inputSchema: {
      type: 'object',
      properties: {
        instruction: { type: 'string', description: 'Natural language or instant command, e.g. "scroll down" or "open the settings page".' },
        mode: { type: 'string', enum: ['background', 'drive', 'guide', 'dry-run'] },
      },
      required: ['instruction'],
      additionalProperties: false,
    },
  },
  {
    name: 'exelyn_screen_mode',
    description: 'Switch the EXELYN screen mode (background, drive, guide, dry-run).',
    inputSchema: {
      type: 'object',
      properties: { mode: { type: 'string', enum: ['background', 'drive', 'guide', 'dry-run'] } },
      required: ['mode'],
      additionalProperties: false,
    },
  },
  {
    name: 'exelyn_screen_stop',
    description: 'Emergency stop: abort planning, release pending confirmations, and stop input injection.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'exelyn_screen_confirm',
    description: 'Approve or reject a pending safety-gate confirmation.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, approve: { type: 'boolean' } },
      required: ['id', 'approve'],
      additionalProperties: false,
    },
  },
];

function text(value) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}

function createMcpHandler(engine) {
  async function call(name, args = {}) {
    const session = engine.current();
    if (name === 'exelyn_screen_observe') {
      const report = await engine.status();
      if (args.includeFrame) {
        const frame = session.snapshotFrame();
        if (frame) report.frame = frame;
      } else if (report.session?.frame) {
        report.session.frame.dataUrl = undefined;
      }
      return text(report);
    }
    if (name === 'exelyn_screen_run') {
      if (args.mode) session.setMode(args.mode);
      const result = await session.instruction(args.instruction);
      return text({ result, status: session.statusReport() });
    }
    if (name === 'exelyn_screen_mode') return text(session.setMode(args.mode));
    if (name === 'exelyn_screen_stop') return text(session.emergencyStop('mcp'));
    if (name === 'exelyn_screen_confirm') return text(session.confirm(args.id, Boolean(args.approve)));
    throw new Error(`Tool tidak dikenal: ${name}`);
  }

  return async function handle(message) {
    const { id, method, params } = message || {};
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO } };
    }
    if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    if (method === 'tools/call') {
      const name = params?.name;
      try {
        const result = await call(name, params?.arguments || {});
        return { jsonrpc: '2.0', id, result };
      } catch (err) {
        return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: err.message }] } };
      }
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  };
}

module.exports = { createMcpHandler, TOOLS, PROTOCOL, SERVER_INFO };
