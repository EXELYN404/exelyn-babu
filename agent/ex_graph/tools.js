'use strict';

// The four agent-facing tools. Output is compact JSON built for an LLM: no
// raw AST dumps, only the fields needed to open a file, judge impact, or pick
// the next read.
const engineModule = require('./index');

function workspaceOf(ctx = {}) {
  return ctx.workspace || (ctx.state && ctx.state.workspace) || process.cwd();
}

function engineFor(ctx = {}) {
  return engineModule.get(workspaceOf(ctx));
}

// Tool results are capped by the runtime at 12k characters, so trim arrays
// here instead of letting the JSON be cut mid-string.
function fit(payload, limit = 11000) {
  let text = JSON.stringify(payload);
  if (text.length <= limit) return text;
  for (const pass of [10, 5, 2]) {
    for (const [key, value] of Object.entries(payload)) {
      if (!Array.isArray(value)) continue;
      payload[key] = value.slice(0, Math.min(value.length, pass * 6));
    }
    for (const layer of payload.layers || []) {
      if (Array.isArray(layer.items)) layer.items = layer.items.slice(0, pass * 4);
    }
    payload.truncated = true;
    text = JSON.stringify(payload);
    if (text.length <= limit) return text;
  }
  return JSON.stringify({ ok: payload.ok !== false, truncated: true, summary: payload.summary || '', node: payload.node || null });
}

function summarize(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

async function search(args = {}, ctx = {}) {
  const engine = engineFor(ctx);
  await engine.ensureReady();
  const query = String(args.query || '').trim();
  const limit = Math.max(1, Math.min(50, Number(args.limit) || 15));
  const nodeType = args.node_type || args.nodeType || 'all';
  const results = engine.search(query, { limit, node_type: nodeType }).map((node) => ({
    node_id: node.id,
    name: node.name,
    type: node.type,
    file_path: node.file_path,
    start_line: node.start_line,
    end_line: node.end_line,
    signature: node.signature,
  }));
  const status = engine.status();
  engine.log(`search "${query}" → ${results.length} node · ${status.nodes} nodes / ${status.edges} edges`);
  return fit({
    ok: true,
    query,
    node_type: nodeType,
    count: results.length,
    summary: `${results.length} node untuk "${query}"`,
    graph: { nodes: status.nodes, edges: status.edges, files: status.files },
    results,
  });
}

async function neighbors(args = {}, ctx = {}) {
  const engine = engineFor(ctx);
  await engine.ensureReady();
  const nodeId = String(args.node_id || args.nodeId || args.id || '').trim();
  const direction = args.direction || 'both';
  const depth = Math.max(1, Math.min(2, Number(args.depth) || 1));
  const result = engine.neighbors(nodeId, { direction, depth });
  if (!result.ok) return JSON.stringify(result);
  engine.log(`neighbors ${result.node.name} · ${result.callers.length} callers / ${result.dependencies.length} dependencies`);
  return fit({
    ...result,
    callers: result.callers.slice(0, 30),
    dependencies: result.dependencies.slice(0, 30),
    summary: `${result.node.name}: ${result.callers.length} callers, ${result.dependencies.length} dependencies`,
  });
}

async function tracePath(args = {}, ctx = {}) {
  const engine = engineFor(ctx);
  await engine.ensureReady();
  const source = String(args.source_query_or_id || args.source || '').trim();
  const target = String(args.target_query_or_id || args.target || '').trim();
  if (!source || !target) return JSON.stringify({ ok: false, error: 'source_query_or_id and target_query_or_id are required' });
  const result = engine.tracePath(source, target);
  if (!result.ok) return JSON.stringify(result);
  engine.log(`trace ${source} → ${target} · ${result.found ? `${result.hops} hops` : 'no path'}`);
  return fit({
    ...result,
    summary: result.found ? `${result.hops} hop: ${result.path.map((node) => node.name).join(' → ')}` : 'tidak ada jalur',
  });
}

async function architectureOverview(args = {}, ctx = {}) {
  const engine = engineFor(ctx);
  await engine.ensureReady();
  const topK = Math.max(1, Math.min(30, Number(args.top_k || args.topK) || 10));
  const result = engine.overview({ top_k: topK });
  engine.log(`overview · ${result.stats.nodes} nodes & ${result.stats.edges} edges across ${result.stats.files} files`);
  return fit({
    ok: true,
    summary: `${result.stats.files} file · ${result.stats.nodes} node · ${result.stats.edges} edge`,
    stats: result.stats,
    modules: result.modules,
    god_nodes: result.god_nodes,
    graph: {
      workspace: result.status.workspace,
      updated_at: result.status.updated_at,
      last_sync_ms: result.status.last_sync_ms,
      parser: result.status.parser,
    },
  });
}

async function syncGraph(args, ctx = {}) {
  const engine = engineFor(ctx);
  const result = await engine.syncGraph({ force: true });
  return JSON.stringify({
    ok: result.ok !== false,
    summary: result.ok === false ? 'sync gagal' : `Mapped ${result.nodes} nodes & ${result.edges} edges`,
    parsed: result.parsed,
    unchanged: result.unchanged,
    removed: result.removed,
    files: result.files,
    nodes: result.nodes,
    edges: result.edges,
    ms: result.last_sync_ms,
  });
}

// One-line card text for the TUI and the web chat.
function cardSummary(name, rawResult) {
  try {
    const data = typeof rawResult === 'string' ? JSON.parse(rawResult) : rawResult;
    if (!data) return '';
    if (data.summary) return summarize(data.summary);
    if (name === 'ex_graph_search') return `${(data.results || []).length} node`;
    return '';
  } catch {
    return '';
  }
}

module.exports = { search, neighbors, tracePath, architectureOverview, syncGraph, cardSummary, engineFor };
