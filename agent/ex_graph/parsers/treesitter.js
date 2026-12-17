'use strict';

// Deterministic AST extraction with tree-sitter (WASM grammars: no native
// build step, so it behaves the same on Termux, Linux and inside the bundled
// binary). Extractors return plain records; cross-file name resolution happens
// in graph.js so a file can be re-parsed without touching its neighbours.
const fs = require('fs');
const path = require('path');

const GRAMMAR_DIR = path.join(__dirname, '..', 'grammars');
const GRAMMAR_FILES = {
  javascript: 'tree-sitter-javascript.wasm',
  typescript: 'tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-tsx.wasm',
  python: 'tree-sitter-python.wasm',
  rust: 'tree-sitter-rust.wasm',
  go: 'tree-sitter-go.wasm',
  json: 'tree-sitter-json.wasm',
  toml: 'tree-sitter-toml.wasm',
  yaml: 'tree-sitter-yaml.wasm',
};

let parserModule = null;
let initPromise = null;
const languageCache = new Map();
const parserCache = new Map();

function available() {
  try {
    return Boolean(require.resolve('web-tree-sitter'));
  } catch {
    return false;
  }
}

async function loadLanguage(language) {
  const file = GRAMMAR_FILES[language];
  if (!file) return null;
  if (languageCache.has(language)) return languageCache.get(language);
  const wasm = path.join(GRAMMAR_DIR, file);
  if (!fs.existsSync(wasm)) return null;
  if (!parserModule) parserModule = require('web-tree-sitter');
  if (!initPromise) initPromise = parserModule.Parser.init();
  await initPromise;
  const loaded = await parserModule.Language.load(wasm);
  languageCache.set(language, loaded);
  return loaded;
}

async function parserFor(language) {
  if (parserCache.has(language)) return parserCache.get(language);
  const lang = await loadLanguage(language);
  if (!lang) return null;
  const parser = new parserModule.Parser();
  parser.setLanguage(lang);
  parserCache.set(language, parser);
  return parser;
}

const text = (node) => (node ? node.text : '');
const lineOf = (node) => (node ? node.startPosition.row + 1 : 0);
const endLineOf = (node) => (node ? node.endPosition.row + 1 : 0);

function firstLine(node, limit = 160) {
  const raw = text(node).split('\n')[0].replace(/\s+/g, ' ').trim();
  const cut = raw.replace(/\s*\{$/, '');
  return cut.length > limit ? `${cut.slice(0, limit - 1)}…` : cut;
}

function child(node, field) {
  try {
    return node.childForFieldName(field);
  } catch {
    return null;
  }
}

function* named(node) {
  if (!node) return;
  const count = node.namedChildCount;
  for (let index = 0; index < count; index += 1) yield node.namedChild(index);
}

function descendants(node, types) {
  if (!node || typeof node.descendantsOfType !== 'function') return [];
  return node.descendantsOfType(types);
}

function lastSegment(value) {
  return String(value || '')
    .replace(/[<>\[\]()&*'"]/g, ' ')
    .trim()
    .split(/::|\.|\/|\\/)
    .filter(Boolean)
    .pop() || '';
}

function precedingComment(node) {
  let previous = node.previousSibling;
  const parts = [];
  let hops = 0;
  while (previous && hops < 6) {
    if (/comment/.test(previous.type)) {
      parts.unshift(text(previous).replace(/^\/\*+|\*+\/$|^\/\/+|\*+/gm, '').replace(/\s+/g, ' ').trim());
      previous = previous.previousSibling;
      hops += 1;
      continue;
    }
    if (previous.type === 'decorator' || previous.type === 'attribute_item') {
      previous = previous.previousSibling;
      hops += 1;
      continue;
    }
    break;
  }
  const doc = parts.filter(Boolean).join(' ').trim();
  return doc.length > 240 ? `${doc.slice(0, 239)}…` : doc;
}

function pythonDocstring(body) {
  const first = body ? body.namedChild(0) : null;
  if (!first || first.type !== 'expression_statement') return '';
  const string = first.namedChild(0);
  if (!string || !/^string/.test(string.type)) return '';
  const raw = text(string).replace(/^[rbuf]*('''|"""|'|")/i, '').replace(/('''|"""|'|")$/, '').trim();
  return raw.split('\n')[0].slice(0, 240);
}

function makeNodeFactory(relPath) {
  const seen = new Map();
  return function make(type, name, node, extra = {}) {
    const key = `${type}:${name}`;
    const count = (seen.get(key) || 0) + 1;
    seen.set(key, count);
    const id = count === 1 ? `${relPath}#${type}:${name}` : `${relPath}#${type}:${name}~${count}`;
    const record = {
      id,
      name,
      type,
      file_path: relPath,
      start_line: lineOf(node),
      end_line: endLineOf(node),
      signature: firstLine(node),
      docstring: extra.docstring || '',
    };
    if (extra.container) record.container = extra.container;
    return record;
  };
}

// Depth-first walk that keeps a stack of the enclosing declarations so a
// method can be attributed to its class and a call to its caller.
function walkTree(root, visit) {
  const stack = [{ node: root, phase: 'enter', depth: 0 }];
  const open = [];
  const containers = [];
  while (stack.length) {
    const item = stack.pop();
    if (item.phase === 'exit') {
      while (open.length && open[open.length - 1].depth >= item.depth) {
        open.pop();
        containers.pop();
      }
      continue;
    }
    const created = visit(item.node, containers.length ? containers[containers.length - 1] : null) || [];
    for (const id of created) {
      containers.push(id);
      open.push({ depth: item.depth });
    }
    stack.push({ phase: 'exit', depth: item.depth });
    for (let index = item.node.childCount - 1; index >= 0; index -= 1) {
      stack.push({ node: item.node.child(index), phase: 'enter', depth: item.depth + 1 });
    }
  }
}

/* ---------------------------- JavaScript / TypeScript ---------------------------- */

const JS_CLASS = new Set(['class_declaration', 'abstract_class_declaration', 'class']);
const JS_FUNCTION = new Set(['function_declaration', 'generator_function_declaration', 'method_definition', 'method_signature', 'abstract_method_signature']);
const JS_INTERFACE = new Set(['interface_declaration', 'type_alias_declaration', 'enum_declaration']);
const JS_DECLARE = new Set(['lexical_declaration', 'variable_declaration']);

function extractJavaScript(tree, relPath) {
  const nodes = [];
  const imports = [];
  const refs = [];
  const make = makeNodeFactory(relPath);
  const fileId = `${relPath}#file`;

  const owner = (container) => container || fileId;

  const declareClass = (node, container) => {
    const nameNode = child(node, 'name');
    if (!nameNode) return [];
    const isInterface = node.type === 'interface_declaration' || node.type === 'type_alias_declaration';
    const created = make(isInterface ? 'interface' : 'class', text(nameNode), node, { docstring: precedingComment(node), container });
    nodes.push(created);
    // Grammars differ: some nest extends_clause/implements_clause inside
    // class_heritage, others list the base types directly.
    const collect = (parent, into) => {
      for (const item of named(parent)) {
        if (item.type === 'extends_clause' || item.type === 'implements_clause') collect(item, into);
        else if (/identifier|member_expression|generic_type|call_expression/.test(item.type)) into.push(item);
      }
    };
    for (const block of named(node)) {
      if (block.type !== 'class_heritage') continue;
      const bases = [];
      collect(block, bases);
      for (const value of bases) {
        const name = lastSegment(text(value));
        if (name) refs.push({ kind: 'inherits', name, from: created.id, line: lineOf(value) });
      }
    }
    return [created.id];
  };

  const declareFunction = (node, container) => {
    const nameNode = child(node, 'name');
    if (!nameNode) return [];
    const created = make('function', text(nameNode), node, { docstring: precedingComment(node), container });
    nodes.push(created);
    return [created.id];
  };

  const declareVariables = (node, container) => {
    const created = [];
    const exported = node.parent && node.parent.type === 'export_statement';
    for (const declarator of named(node)) {
      if (declarator.type !== 'variable_declarator') continue;
      const nameNode = child(declarator, 'name');
      const value = child(declarator, 'value');
      if (!nameNode || nameNode.type !== 'identifier') continue;
      const name = text(nameNode);
      const isFunction = value && /arrow_function|function_expression|function$/.test(value.type);
      const moduleLevel = !container;
      const isConstant = moduleLevel && (exported || /^[A-Z][A-Z0-9_]*$/.test(name));
      if (isFunction) {
        const record = make('function', name, declarator, { docstring: precedingComment(node), container });
        nodes.push(record);
        created.push(record.id);
      } else if (isConstant) {
        const record = make('constant', name, declarator, { docstring: precedingComment(node), container });
        nodes.push(record);
      }
    }
    return created;
  };

  const visit = (node, container) => {
    if (JS_CLASS.has(node.type) || JS_INTERFACE.has(node.type)) return declareClass(node, container);
    if (JS_FUNCTION.has(node.type)) return declareFunction(node, container);
    if (JS_DECLARE.has(node.type)) return declareVariables(node, container);
    if (node.type === 'import_statement') {
      const source = [...named(node)].find((item) => item.type === 'string');
      const module = source ? text(source).replace(/['"`]/g, '') : '';
      const names = [];
      for (const spec of descendants(node, ['import_specifier'])) {
        const name = lastSegment(text(spec).split(/\s+as\s+/)[0]);
        if (name && !names.includes(name)) names.push(name);
      }
      if (module) imports.push({ module, names, line: lineOf(node) });
      return [];
    }
    if (node.type === 'call_expression' || node.type === 'new_expression') {
      const fn = child(node, 'function') || child(node, 'constructor');
      let name = '';
      if (fn) {
        if (fn.type === 'identifier' || fn.type === 'type_identifier') name = text(fn);
        else if (fn.type === 'member_expression') name = lastSegment(text(fn));
        else if (fn.type === 'super') name = 'super';
      }
      if (name && name !== 'require') refs.push({ kind: 'calls', name, from: owner(container), line: lineOf(node) });
      if (fn && text(fn) === 'require') {
        const callArgs = child(node, 'arguments') || named(node).next().value;
        const first = callArgs && callArgs.namedChild ? callArgs.namedChild(0) : callArgs;
        const module = first ? text(first).replace(/['"`]/g, '') : '';
        if (module) imports.push({ module, names: [], line: lineOf(node) });
      }
    }
    return [];
  };

  walkTree(tree.rootNode, visit);
  return { nodes, imports, refs };
}

/* ---------------------------- Python ---------------------------- */

function extractPython(tree, relPath) {
  const nodes = [];
  const imports = [];
  const refs = [];
  const make = makeNodeFactory(relPath);
  const fileId = `${relPath}#file`;

  const visit = (node, container) => {
    if (node.type === 'class_definition') {
      const nameNode = child(node, 'name');
      if (!nameNode) return [];
      const created = make('class', text(nameNode), node, {
        docstring: pythonDocstring(child(node, 'body')) || precedingComment(node),
        container,
      });
      nodes.push(created);
      const supers = child(node, 'superclasses');
      for (const arg of named(supers)) {
        const name = lastSegment(text(arg));
        if (name) refs.push({ kind: 'inherits', name, from: created.id, line: lineOf(arg) });
      }
      return [created.id];
    }
    if (node.type === 'function_definition') {
      const nameNode = child(node, 'name');
      if (!nameNode) return [];
      const created = make('function', text(nameNode), node, {
        docstring: pythonDocstring(child(node, 'body')) || precedingComment(node),
        container,
      });
      nodes.push(created);
      return [created.id];
    }
    if (node.type === 'import_statement') {
      for (const target of named(node)) {
        if (!/dotted_name|aliased_import/.test(target.type)) continue;
        const module = text(target).split(/\s+as\s+/)[0];
        if (module) imports.push({ module, names: [], line: lineOf(node) });
      }
      return [];
    }
    if (node.type === 'import_from_statement') {
      const moduleNode = child(node, 'module_name') || named(node).next().value;
      const module = moduleNode ? text(moduleNode) : '';
      const names = [...named(node)]
        .filter((item) => item.type === 'dotted_name' && item !== moduleNode)
        .map((item) => text(item).split(/\s+as\s+/)[0]);
      if (module) imports.push({ module, names, line: lineOf(node) });
      return [];
    }
    if (node.type === 'call') {
      const fn = child(node, 'function') || named(node).next().value;
      const name = fn ? lastSegment(text(fn)) : '';
      if (name) refs.push({ kind: 'calls', name, from: container || fileId, line: lineOf(node) });
    }
    return [];
  };

  walkTree(tree.rootNode, visit);
  return { nodes, imports, refs };
}

/* ---------------------------- Rust ---------------------------- */

const RUST_TYPES = {
  struct_item: 'class',
  enum_item: 'class',
  union_item: 'class',
  trait_item: 'interface',
  type_item: 'interface',
  impl_item: 'class',
  function_item: 'function',
  const_item: 'constant',
  static_item: 'constant',
};

function extractRust(tree, relPath) {
  const nodes = [];
  const imports = [];
  const refs = [];
  const make = makeNodeFactory(relPath);
  const fileId = `${relPath}#file`;

  const visit = (node, container) => {
    const type = RUST_TYPES[node.type];
    if (type) {
      const nameNode = child(node, 'name') || (node.type === 'impl_item' ? child(node, 'type') : null);
      if (!nameNode) return [];
      const name = lastSegment(text(nameNode)) || text(nameNode);
      const created = make(type, name, node, { docstring: precedingComment(node), container });
      nodes.push(created);
      if (node.type === 'impl_item') {
        const trait = child(node, 'trait');
        if (trait) refs.push({ kind: 'inherits', name: lastSegment(text(trait)), from: created.id, line: lineOf(trait) });
      }
      return [created.id];
    }
    if (node.type === 'use_declaration') {
      const arg = child(node, 'argument') || named(node).next().value;
      const module = text(arg).replace(/\{[\s\S]*$/, '').replace(/::\s*$/, '').trim();
      if (module) imports.push({ module, names: [], line: lineOf(node) });
      return [];
    }
    if (node.type === 'mod_item') {
      const nameNode = child(node, 'name');
      if (nameNode) imports.push({ module: text(nameNode), names: [], line: lineOf(node) });
      return [];
    }
    if (node.type === 'call_expression') {
      const fn = child(node, 'function') || named(node).next().value;
      const name = fn ? lastSegment(text(fn)) : '';
      if (name) refs.push({ kind: 'calls', name, from: container || fileId, line: lineOf(node) });
    }
    return [];
  };

  walkTree(tree.rootNode, visit);
  return { nodes, imports, refs };
}

/* ---------------------------- Go ---------------------------- */

function extractGo(tree, relPath) {
  const nodes = [];
  const imports = [];
  const refs = [];
  const make = makeNodeFactory(relPath);
  const fileId = `${relPath}#file`;

  const visit = (node, container) => {
    if (node.type === 'type_declaration') {
      const created = [];
      for (const spec of named(node)) {
        if (spec.type !== 'type_spec') continue;
        const nameNode = child(spec, 'name');
        if (!nameNode) continue;
        const target = child(spec, 'type');
        const record = make(target && target.type === 'interface_type' ? 'interface' : 'class', text(nameNode), spec, {
          docstring: precedingComment(node),
          container,
        });
        nodes.push(record);
        created.push(record.id);
        if (target && target.type === 'struct_type') {
          for (const field of named(target)) {
            for (const decl of named(field)) {
              const fieldType = child(decl, 'type');
              if (fieldType && !child(decl, 'name') && /type_identifier|qualified_type/.test(fieldType.type)) {
                refs.push({ kind: 'inherits', name: lastSegment(text(fieldType)), from: record.id, line: lineOf(decl) });
              }
            }
          }
        }
      }
      return created;
    }
    if (node.type === 'function_declaration' || node.type === 'method_declaration') {
      const nameNode = child(node, 'name');
      if (!nameNode) return [];
      const receiver = child(node, 'receiver');
      const ownerName = receiver ? lastSegment(text(receiver).replace(/[*()]/g, '').trim().split(/\s+/)[0]) : '';
      const record = make('function', text(nameNode), node, {
        docstring: precedingComment(node),
        container: ownerName || container,
      });
      nodes.push(record);
      return [record.id];
    }
    if (node.type === 'import_declaration') {
      for (const spec of descendants(node, ['import_spec'])) {
        const pathNode = child(spec, 'path');
        const module = pathNode ? text(pathNode).replace(/"/g, '') : '';
        if (module) imports.push({ module, names: [], line: lineOf(spec) });
      }
      return [];
    }
    if (node.type === 'call_expression') {
      const fn = child(node, 'function') || named(node).next().value;
      const name = fn ? lastSegment(text(fn)) : '';
      if (name) refs.push({ kind: 'calls', name, from: container || fileId, line: lineOf(node) });
    }
    return [];
  };

  walkTree(tree.rootNode, visit);
  return { nodes, imports, refs };
}

/* ---------------------------- JSON / TOML / YAML ---------------------------- */

function extractData(language, tree, relPath) {
  const nodes = [];
  const make = makeNodeFactory(relPath);
  const root = tree.rootNode;
  const seen = new Set();
  const add = (name, node) => {
    const clean = String(name || '').replace(/^"|"$/g, '').replace(/:$/, '');
    if (!clean || seen.has(clean) || clean.length > 80 || seen.size >= 40) return;
    seen.add(clean);
    nodes.push(make('constant', clean, node));
  };
  if (language === 'json') {
    const first = root.namedChild(0);
    if (first && first.type === 'object') {
      for (const pair of named(first)) add(text(pair.namedChild(0)), pair);
    }
  } else if (language === 'toml') {
    for (const pair of descendants(root, ['pair'])) add(text(pair.namedChild(0)), pair);
  } else if (language === 'yaml') {
    for (const pair of descendants(root, ['block_mapping_pair', 'flow_pair'])) add(text(pair.namedChild(0)), pair);
  }
  return { nodes, imports: [], refs: [] };
}

const EXTRACTORS = {
  javascript: extractJavaScript,
  typescript: extractJavaScript,
  tsx: extractJavaScript,
  python: extractPython,
  rust: extractRust,
  go: extractGo,
  json: (tree, relPath) => extractData('json', tree, relPath),
  toml: (tree, relPath) => extractData('toml', tree, relPath),
  yaml: (tree, relPath) => extractData('yaml', tree, relPath),
};

async function parse(language, source, relPath) {
  const extractor = EXTRACTORS[language];
  if (!extractor) return null;
  const parser = await parserFor(language);
  if (!parser) return null;
  const tree = parser.parse(source);
  if (!tree) return null;
  try {
    return extractor(tree, relPath);
  } finally {
    // The YAML grammar throws inside tree.delete() in web-tree-sitter 0.25;
    // leaking four trees is cheaper than losing the fast parser for the repo.
    if (language !== 'yaml') {
      try {
        const pending = tree.delete();
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch {}
    }
  }
}

module.exports = { parse, available, GRAMMAR_FILES, GRAMMAR_DIR };
