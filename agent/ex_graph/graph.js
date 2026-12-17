'use strict';

// Graph construction and query primitives. Everything here is pure: it takes
// the stored per-file records and returns nodes, edges, and answers.
const path = require('path');

const EDGE_TYPES = ['DEFINES', 'IMPORTS', 'CALLS', 'INHERITS_OR_IMPLEMENTS'];
const NODE_TYPES = ['file', 'class', 'function', 'interface', 'constant'];

const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rs', '.go', '.json', '.toml', '.yaml', '.yml', '.sql'];
const INDEX_FILES = ['index.ts', 'index.tsx', 'index.js', 'index.jsx', 'mod.rs', '__init__.py', 'main.go', 'lib.rs'];

function fileNodeId(relPath) {
  return `${relPath}#file`;
}

function makeFileNode(relPath, language) {
  return {
    id: fileNodeId(relPath),
    name: path.posix.basename(relPath),
    type: 'file',
    file_path: relPath,
    start_line: 1,
    end_line: 1,
    signature: relPath,
    docstring: '',
    language,
  };
}

function moduleCandidates(base) {
  const out = [];
  for (const ext of EXTENSIONS) out.push(`${base}${ext}`);
  for (const index of INDEX_FILES) out.push(path.posix.join(base, index));
  return out;
}

function buildFileIndex(files) {
  const byBase = new Map();
  for (const file of files.keys()) {
    const base = path.posix.basename(file).replace(/\.[^.]+$/, '');
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(file);
  }
  return { files, byBase };
}

// Resolve an import specifier to a file that is actually in the index.
function resolveModule(fromRel, module, files, language) {
  const index = files instanceof Map ? buildFileIndex(files) : files;
  const set = index.files;
  const has = (candidate) => set.has(candidate);
  const spec = String(module || '').trim();
  if (!spec) return null;
  if (spec.startsWith('.')) {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
    const direct = has(base) ? base : moduleCandidates(base).find(has);
    return direct || null;
  }
  if (language === 'rust') {
    const cleaned = spec.replace(/^(crate|super|self)::/, '').replace(/::/g, '/');
    const bases = [];
    if (spec.startsWith('super')) bases.push(path.posix.join(path.posix.dirname(fromRel), '..', cleaned));
    bases.push(cleaned, path.posix.join('src', cleaned));
    for (const base of bases) {
      const hit = has(base) ? base : moduleCandidates(path.posix.normalize(base)).find(has);
      if (hit) return hit;
    }
    return null;
  }
  if (language === 'python') {
    const base = spec.replace(/\./g, '/');
    const direct = moduleCandidates(base).find(has);
    if (direct) return direct;
    const tail = base.split('/').pop();
    for (const candidate of index.byBase.get(tail) || []) {
      if (candidate.endsWith(`/${base}.py`) || candidate.endsWith(`/${base}/__init__.py`)) return candidate;
    }
    return null;
  }
  if (language === 'go') {
    const tail = spec.split('/').pop();
    for (const candidate of index.byBase.get(tail) || []) {
      if (path.posix.dirname(candidate) === spec || candidate.endsWith(`${spec}.go`)) return candidate;
    }
    for (const candidate of set.keys()) {
      if (candidate.endsWith(`/${spec}/`)) return candidate;
    }
    return null;
  }
  // Absolute-ish specifiers (npm packages, stdlib) have no file in the index.
  const relativeGuess = spec.replace(/^[@~]\//, '').replace(/^\//, '');
  const guess = moduleCandidates(relativeGuess).find(has);
  return guess || null;
}

function uniqueKey(edge) {
  return `${edge.type}|${edge.from}|${edge.to}`;
}

// Turn per-file records into the final node list and edge list. Resolution is
// global on purpose: a file edit can change who resolves to whom.
function build(fileRecords) {
  const nodes = [];
  const files = new Map();
  const byName = new Map();
  const addName = (name, id) => {
    if (!name) return;
    if (!byName.has(name)) byName.set(name, []);
    const list = byName.get(name);
    if (!list.includes(id)) list.push(id);
  };

  for (const [relPath, record] of Object.entries(fileRecords)) {
    const fileNode = makeFileNode(relPath, record.language);
    fileNode.end_line = Math.max(1, record.lines || 1);
    fileNode.signature = record.summary || relPath;
    nodes.push(fileNode);
    files.set(relPath, fileNode);
    for (const node of record.nodes || []) {
      nodes.push(node);
      if (node.type !== 'file' && node.type !== 'constant') addName(node.name, node.id);
    }
  }

  const fileIndex = buildFileIndex(files);
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edges = [];
  const seen = new Set();
  const addEdge = (from, to, type, line = 0, filePath = '') => {
    if (!from || !to || from === to) return;
    if (!nodeById.has(from) || !nodeById.has(to)) return;
    const edge = { from, to, type, line, file_path: filePath };
    const key = uniqueKey(edge);
    if (seen.has(key)) return;
    seen.add(key);
    edges.push(edge);
  };

  const sameFileCandidates = (ids, relPath) => ids.filter((id) => nodeById.get(id) && nodeById.get(id).file_path === relPath);

  for (const [relPath, record] of Object.entries(fileRecords)) {
    const fromFile = fileNodeId(relPath);
    for (const node of record.nodes || []) addEdge(fromFile, node.id, 'DEFINES', node.start_line, relPath);
    for (const item of record.imports || []) {
      const target = resolveModule(relPath, item.module, fileIndex, record.language);
      if (target) addEdge(fromFile, fileNodeId(target), 'IMPORTS', item.line, relPath);
    }
    for (const ref of record.refs || []) {
      const ids = byName.get(ref.name);
      if (!ids || !ids.length) continue;
      let target = null;
      if (ref.kind === 'inherits') {
        const pool = ids.filter((id) => /class|interface/.test(nodeById.get(id).type));
        target = sameFileCandidates(pool, relPath)[0] || (pool.length === 1 ? pool[0] : null);
        if (target) addEdge(ref.from, target, 'INHERITS_OR_IMPLEMENTS', ref.line, relPath);
        continue;
      }
      // A call can target a function or a class constructor; functions win
      // when both share a name.
      const pool = ids
        .filter((id) => /function|class/.test(nodeById.get(id).type))
        .sort((a, b) => (nodeById.get(a).type === 'function' ? 0 : 1) - (nodeById.get(b).type === 'function' ? 0 : 1));
      if (!pool.length) continue;
      const local = sameFileCandidates(pool, relPath);
      if (local.length === 1) target = local[0];
      else if (local.length > 1) {
        const owner = nodeById.get(ref.from);
        const container = owner && owner.container;
        target = local.find((id) => nodeById.get(id).container === container) || local[0];
      } else if (pool.length === 1) target = pool[0];
      if (target) addEdge(ref.from, target, 'CALLS', ref.line, relPath);
    }
  }

  return { nodes, edges, byName, nodeById, files, nodeCount: nodes.length, edgeCount: edges.length };
}

function normalizeType(nodeType) {
  const value = String(nodeType || 'all').toLowerCase();
  return ['all', 'file', 'function', 'class', 'interface', 'constant'].includes(value) ? value : 'all';
}

function search(graph, query, options = {}) {
  const limit = Math.max(1, Math.min(100, Number(options.limit) || 15));
  const type = normalizeType(options.node_type || options.nodeType);
  const raw = String(query || '').trim();
  const needle = raw.toLowerCase();
  const scored = [];
  for (const node of graph.nodes) {
    if (type !== 'all' && node.type !== type) continue;
    const name = String(node.name || '').toLowerCase();
    const file = String(node.file_path || '').toLowerCase();
    let score = 0;
    if (!needle) score = 1;
    else if (name === needle) score = 100;
    else if (name.startsWith(needle)) score = 80;
    else if (name.includes(needle)) score = 60;
    else if (file.includes(needle)) score = 40;
    else if (String(node.signature || '').toLowerCase().includes(needle)) score = 20;
    else if (String(node.docstring || '').toLowerCase().includes(needle)) score = 10;
    if (!score) continue;
    if (node.type === 'file') score -= 5;
    scored.push({ node, score });
  }
  scored.sort((a, b) => b.score - a.score || a.node.name.length - b.node.name.length || a.node.file_path.localeCompare(b.node.file_path));
  return scored.slice(0, limit).map((item) => item.node);
}

function resolveInput(graph, input) {
  const value = String(input || '').trim();
  if (!value) return null;
  if (graph.nodeById.has(value)) return graph.nodeById.get(value);
  const exact = graph.nodes.find((node) => node.id.toLowerCase() === value.toLowerCase());
  if (exact) return exact;
  return search(graph, value, { limit: 1 })[0] || null;
}

function compactNode(node) {
  if (!node) return null;
  return {
    id: node.id,
    name: node.name,
    type: node.type,
    file_path: node.file_path,
    start_line: node.start_line,
    end_line: node.end_line,
    signature: node.signature,
  };
}

function adjacency(graph) {
  const out = new Map();
  const incoming = new Map();
  for (const edge of graph.edges) {
    if (!out.has(edge.from)) out.set(edge.from, []);
    out.get(edge.from).push(edge);
    if (!incoming.has(edge.to)) incoming.set(edge.to, []);
    incoming.get(edge.to).push(edge);
  }
  return { out, incoming };
}

function neighbors(graph, nodeId, options = {}) {
  const direction = ['incoming', 'outgoing', 'both'].includes(options.direction) ? options.direction : 'both';
  const depth = Math.max(1, Math.min(2, Number(options.depth) || 1));
  const start = resolveInput(graph, nodeId);
  if (!start) return { ok: false, error: `node not found: ${nodeId}` };
  const { out, incoming } = adjacency(graph);

  const layers = [];
  let frontier = new Set([start.id]);
  const visited = new Set([start.id]);
  for (let level = 1; level <= depth; level += 1) {
    const next = new Set();
    const items = [];
    for (const id of frontier) {
      if (direction !== 'outgoing') {
        for (const edge of incoming.get(id) || []) {
          if (visited.has(edge.from)) continue;
          next.add(edge.from);
          items.push({ relation: edge.type, direction: 'incoming', line: edge.line, ...compactNode(graph.nodeById.get(edge.from)) });
        }
      }
      if (direction !== 'incoming') {
        for (const edge of out.get(id) || []) {
          if (visited.has(edge.to)) continue;
          next.add(edge.to);
          items.push({ relation: edge.type, direction: 'outgoing', line: edge.line, ...compactNode(graph.nodeById.get(edge.to)) });
        }
      }
    }
    for (const id of next) visited.add(id);
    if (!items.length) break;
    layers.push({ depth: level, count: items.length, items: items.slice(0, 60) });
    frontier = next;
  }

  const direct = layers[0] ? layers[0].items : [];
  return {
    ok: true,
    node: compactNode(start),
    callers: direct.filter((item) => item.direction === 'incoming'),
    dependencies: direct.filter((item) => item.direction === 'outgoing'),
    layers,
    ...(layers[0] && layers[0].items.length < layers[0].count ? { truncated: true } : {}),
  };
}

function tracePath(graph, sourceInput, targetInput) {
  const source = resolveInput(graph, sourceInput);
  const target = resolveInput(graph, targetInput);
  if (!source) return { ok: false, error: `source not found: ${sourceInput}` };
  if (!target) return { ok: false, error: `target not found: ${targetInput}` };
  if (source.id === target.id) return { ok: true, hops: 0, path: [compactNode(source)], edges: [] };
  const { out, incoming } = adjacency(graph);
  const previous = new Map([[source.id, null]]);
  const queue = [source.id];
  let found = false;
  while (queue.length && !found) {
    const id = queue.shift();
    const links = [
      ...(out.get(id) || []).map((edge) => ({ next: edge.to, edge })),
      ...(incoming.get(id) || []).map((edge) => ({ next: edge.from, edge })),
    ];
    for (const link of links) {
      if (previous.has(link.next)) continue;
      previous.set(link.next, { from: id, edge: link.edge });
      if (link.next === target.id) {
        found = true;
        break;
      }
      queue.push(link.next);
    }
  }
  if (!found) return { ok: true, found: false, source: compactNode(source), target: compactNode(target), path: [], edges: [] };
  const pathIds = [];
  const pathEdges = [];
  let cursor = target.id;
  while (cursor) {
    pathIds.unshift(cursor);
    const step = previous.get(cursor);
    if (!step) break;
    pathEdges.unshift({ type: step.edge.type, from: step.edge.from, to: step.edge.to, line: step.edge.line });
    cursor = step.from;
  }
  return {
    ok: true,
    found: true,
    hops: pathIds.length - 1,
    path: pathIds.map((id) => compactNode(graph.nodeById.get(id))),
    edges: pathEdges,
  };
}

function overview(graph, options = {}) {
  const topK = Math.max(1, Math.min(50, Number(options.top_k || options.topK) || 10));
  const byType = {};
  for (const node of graph.nodes) byType[node.type] = (byType[node.type] || 0) + 1;
  const degree = new Map();
  const bump = (id) => degree.set(id, (degree.get(id) || 0) + 1);
  for (const edge of graph.edges) {
    bump(edge.from);
    bump(edge.to);
  }
  const hubs = [...degree.entries()]
    .map(([id, score]) => ({ node: graph.nodeById.get(id), score }))
    .filter((item) => item.node && item.node.type !== 'file')
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((item) => ({ ...compactNode(item.node), degree: item.score }));

  const perFile = new Map();
  for (const node of graph.nodes) {
    if (node.type === 'file') continue;
    perFile.set(node.file_path, (perFile.get(node.file_path) || 0) + 1);
  }
  const modules = [...perFile.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topK)
    .map(([file, count]) => ({ file, nodes: count }));

  const edgeTypes = {};
  for (const edge of graph.edges) edgeTypes[edge.type] = (edgeTypes[edge.type] || 0) + 1;

  return {
    ok: true,
    stats: {
      files: graph.files ? graph.files.size : Object.keys(graph.fileRecords || {}).length,
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      by_type: byType,
      by_relation: edgeTypes,
    },
    modules,
    god_nodes: hubs,
  };
}

module.exports = {
  build,
  search,
  neighbors,
  tracePath,
  overview,
  resolveInput,
  compactNode,
  fileNodeId,
  resolveModule,
  NODE_TYPES,
  EDGE_TYPES,
};
