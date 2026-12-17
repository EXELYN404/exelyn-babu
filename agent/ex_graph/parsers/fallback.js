'use strict';

// Structural fallback used when the WASM grammars cannot be loaded (for
// example inside a single-file bundle without the asset files). It is
// deterministic and language aware, but coarser than the tree-sitter path:
// declarations come from anchored patterns plus brace/indent matching.
const KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'typeof', 'sizeof', 'new',
  'await', 'yield', 'else', 'do', 'try', 'with', 'super', 'this', 'print', 'println', 'match',
  'case', 'in', 'of', 'throw', 'delete', 'void', 'assert', 'require',
]);

function stripLine(line) {
  return line.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/, '').replace(/#.*$/, (match) => (match.startsWith('#!') ? match : ' '));
}

function depthMap(lines) {
  const depths = [];
  let depth = 0;
  let inBlockComment = false;
  let inTemplate = false;
  for (const raw of lines) {
    let line = raw;
    if (inBlockComment) {
      const end = line.indexOf('*/');
      if (end === -1) {
        depths.push(depth);
        continue;
      }
      line = line.slice(end + 2);
      inBlockComment = false;
    }
    const start = line.indexOf('/*');
    if (start !== -1 && line.indexOf('*/', start) === -1) {
      inBlockComment = true;
      line = line.slice(0, start);
    }
    let clean = '';
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (char === '"' || char === "'" || char === '`') {
        const quote = char;
        if (quote === '`') inTemplate = !inTemplate;
        index += 1;
        while (index < line.length) {
          if (line[index] === '\\') { index += 2; continue; }
          if (line[index] === quote) break;
          index += 1;
        }
        continue;
      }
      clean += char;
    }
    depths.push(depth);
    for (const char of clean) {
      if (char === '{') depth += 1;
      else if (char === '}') depth = Math.max(0, depth - 1);
    }
  }
  return depths;
}

function endOfBlock(lines, depths, startIndex, baseDepth) {
  for (let index = startIndex; index < lines.length; index += 1) {
    if (depths[index] === baseDepth && index > startIndex && /^\s*}/.test(lines[index])) return index + 1;
  }
  return Math.min(lines.length, startIndex + 40);
}

function makeNodes(relPath) {
  const seen = new Map();
  return (type, name, startLine, endLine, signature, docstring = '', container = '') => {
    const key = `${type}:${name}`;
    const count = (seen.get(key) || 0) + 1;
    seen.set(key, count);
    const id = count === 1 ? `${relPath}#${type}:${name}` : `${relPath}#${type}:${name}~${count}`;
    const record = { id, name, type, file_path: relPath, start_line: startLine, end_line: endLine, signature: signature.slice(0, 160), docstring };
    if (container) record.container = container;
    return record;
  };
}

const JS_PATTERNS = [
  { re: /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, type: 'class' },
  { re: /^\s*(?:export\s+)?(?:default\s+)?interface\s+([A-Za-z_$][\w$]*)/, type: 'interface' },
  { re: /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*=/, type: 'interface' },
  { re: /^\s*(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, type: 'function' },
  { re: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/, type: 'function' },
  { re: /^\s+(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/, type: 'function', method: true },
];

function extractJavaScript(source, relPath) {
  const lines = source.split('\n');
  const depths = depthMap(lines);
  const make = makeNodes(relPath);
  const nodes = [];
  const imports = [];
  const refs = [];
  const fileId = `${relPath}#file`;
  const containerByDepth = new Map();

  lines.forEach((raw, index) => {
    const line = stripLine(raw);
    const depth = depths[index];
    const importMatch = line.match(/^\s*(?:import|export)\s[\s\S]*?from\s+['"]([^'"]+)['"]/) || line.match(/require\(\s*['"]([^'"]+)['"]\s*\)/);
    if (importMatch) imports.push({ module: importMatch[1], names: [], line: index + 1 });
    const container = containerByDepth.get(depth - 1) || null;
    for (const pattern of JS_PATTERNS) {
      if (pattern.method && depth === 0) continue;
      const match = line.match(pattern.re);
      if (!match) continue;
      const name = match[1];
      if (!name || KEYWORDS.has(name)) continue;
      if (pattern.method && !/^\s{2,}/.test(raw)) continue;
      const end = endOfBlock(lines, depths, index, depth);
      const record = make(pattern.type, name, index + 1, end, line.trim(), '', container || undefined);
      nodes.push(record);
      containerByDepth.set(depth, record.id);
      break;
    }
    const call = line.match(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*\(/);
    if (call && !KEYWORDS.has(call[1]) && !/^\s*(?:if|for|while|switch|catch|function|return)\b/.test(line)) {
      const owner = containerByDepth.get(depth) || [...containerByDepth.entries()].filter(([key]) => key < depth).map(([, value]) => value).pop() || fileId;
      refs.push({ kind: 'calls', name: call[1], from: owner, line: index + 1 });
    }
  });
  return { nodes, imports, refs };
}

function extractPython(source, relPath) {
  const lines = source.split('\n');
  const make = makeNodes(relPath);
  const nodes = [];
  const imports = [];
  const refs = [];
  const fileId = `${relPath}#file`;
  const stack = [];
  lines.forEach((raw, index) => {
    const line = raw.replace(/\s+#.*$/, '');
    if (!line.trim()) return;
    const indent = raw.match(/^\s*/)[0].replace(/\t/g, '    ').length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const container = stack.length ? stack[stack.length - 1].id : null;
    let match = line.match(/^(\s*)class\s+([A-Za-z_]\w*)\s*(?:\(([^)]*)\))?\s*:/);
    if (match) {
      const bases = (match[3] || '').split(',').map((item) => item.trim()).filter(Boolean);
      let end = index + 1;
      for (let next = index + 1; next < lines.length; next += 1) {
        if (!lines[next].trim()) continue;
        const nextIndent = lines[next].match(/^\s*/)[0].replace(/\t/g, '    ').length;
        if (nextIndent <= indent) break;
        end = next + 1;
      }
      const record = make('class', match[2], index + 1, end, line.trim(), '', container || undefined);
      nodes.push(record);
      for (const base of bases) refs.push({ kind: 'inherits', name: base.split('.').pop(), from: record.id, line: index + 1 });
      stack.push({ indent, id: record.id });
      return;
    }
    match = line.match(/^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
    if (match) {
      let end = index + 1;
      for (let next = index + 1; next < lines.length; next += 1) {
        if (!lines[next].trim()) continue;
        const nextIndent = lines[next].match(/^\s*/)[0].replace(/\t/g, '    ').length;
        if (nextIndent <= indent) break;
        end = next + 1;
      }
      const record = make('function', match[2], index + 1, end, line.trim(), '', container || undefined);
      nodes.push(record);
      stack.push({ indent, id: record.id });
      return;
    }
    match = line.match(/^(\s*)from\s+([.\w]+)\s+import\s+(.+)$/);
    if (match) {
      imports.push({ module: match[2], names: match[3].split(',').map((item) => item.trim().split(/\s+as\s+/)[0]).filter(Boolean), line: index + 1 });
      return;
    }
    match = line.match(/^(\s*)import\s+([.\w]+)/);
    if (match) {
      imports.push({ module: match[2], names: [], line: index + 1 });
      return;
    }
    const call = line.match(/([A-Za-z_]\w*)\s*\(/);
    if (call && !KEYWORDS.has(call[1])) {
      refs.push({ kind: 'calls', name: call[1], from: container || fileId, line: index + 1 });
    }
  });
  return { nodes, imports, refs };
}

const BRACE_PATTERNS = {
  rust: [
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/, type: 'class' },
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/, type: 'class' },
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_]\w*)/, type: 'interface' },
    { re: /^\s*impl(?:<[^>]*>)?\s+(?:[A-Za-z_]\w*\s+for\s+)?([A-Za-z_]\w*)/, type: 'class' },
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/, type: 'function' },
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?const\s+([A-Z][A-Z0-9_]*)\s*:/, type: 'constant' },
  ],
  go: [
    { re: /^\s*type\s+([A-Za-z_]\w*)\s+struct\b/, type: 'class' },
    { re: /^\s*type\s+([A-Za-z_]\w*)\s+interface\b/, type: 'interface' },
    { re: /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/, type: 'function' },
  ],
};

function extractBraceLanguage(language, source, relPath) {
  const lines = source.split('\n');
  const depths = depthMap(lines);
  const make = makeNodes(relPath);
  const nodes = [];
  const imports = [];
  const refs = [];
  const fileId = `${relPath}#file`;
  const containerByDepth = new Map();
  const patterns = BRACE_PATTERNS[language] || [];
  lines.forEach((raw, index) => {
    const line = stripLine(raw);
    const depth = depths[index];
    const useMatch = line.match(/^\s*(?:pub\s+)?use\s+([\w:]+)/) || line.match(/^\s*(?:import\s+)?["`]([\w./-]+)["`]/);
    if (useMatch && (language === 'rust' ? /use\s/.test(line) : /import|"/.test(line))) {
      imports.push({ module: useMatch[1], names: [], line: index + 1 });
    }
    const container = containerByDepth.get(depth - 1) || null;
    for (const pattern of patterns) {
      const match = line.match(pattern.re);
      if (!match) continue;
      const name = match[1];
      if (!name || KEYWORDS.has(name)) continue;
      const end = endOfBlock(lines, depths, index, depth);
      const record = make(pattern.type, name, index + 1, end, line.trim(), '', container || undefined);
      nodes.push(record);
      if (pattern.type !== 'constant') containerByDepth.set(depth, record.id);
      break;
    }
    const call = line.match(/(?:^|[^\w$.])([A-Za-z_]\w*)\s*\(/);
    if (call && !KEYWORDS.has(call[1])) {
      const owner = containerByDepth.get(depth) || [...containerByDepth.entries()].filter(([key]) => key < depth).map(([, value]) => value).pop() || fileId;
      refs.push({ kind: 'calls', name: call[1], from: owner, line: index + 1 });
    }
  });
  return { nodes, imports, refs };
}

function extractSql(source, relPath) {
  const make = makeNodes(relPath);
  const nodes = [];
  const refs = [];
  const pattern = /create\s+(?:or\s+replace\s+)?(table|view|function|procedure|index|type)\s+(?:if\s+not\s+exists\s+)?["'`]?([\w.]+)["'`]?/gi;
  let match;
  while ((match = pattern.exec(source))) {
    const kind = match[1].toLowerCase();
    const name = match[2].split('.').pop();
    const startLine = source.slice(0, match.index).split('\n').length;
    const type = kind === 'function' || kind === 'procedure' ? 'function' : kind === 'index' ? 'constant' : 'class';
    nodes.push(make(type, name, startLine, startLine, match[0].replace(/\s+/g, ' ').trim()));
  }
  const reference = /references\s+["'`]?([\w.]+)["'`]?/gi;
  while ((match = reference.exec(source))) {
    const name = match[1].split('.').pop();
    const line = source.slice(0, match.index).split('\n').length;
    refs.push({ kind: 'calls', name, from: `${relPath}#file`, line });
  }
  return { nodes, imports: [], refs };
}

function extractData(language, source, relPath) {
  const make = makeNodes(relPath);
  const nodes = [];
  const seen = new Set();
  const lines = source.split('\n');
  const add = (name, line) => {
    const clean = String(name || '').replace(/^["']|["']$/g, '').replace(/:$/, '');
    if (!clean || seen.has(clean) || clean.length > 80) return;
    seen.add(clean);
    nodes.push(make('constant', clean, line, line, `${clean} = …`));
  };
  if (language === 'json') {
    try {
      const parsed = JSON.parse(source);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const key of Object.keys(parsed)) add(key, 1);
      }
    } catch {}
  } else {
    lines.forEach((raw, index) => {
      const line = raw.replace(/\s+#.*$/, '');
      const match = line.match(/^\s*(?:\[([^\]]+)\]|["']?([\w.-]+)["']?\s*[:=])/);
      if (match) add(match[1] || match[2], index + 1);
    });
  }
  return { nodes, imports: [], refs: [] };
}

function parse(language, source, relPath) {
  if (language === 'javascript' || language === 'typescript' || language === 'tsx') return extractJavaScript(source, relPath);
  if (language === 'python') return extractPython(source, relPath);
  if (language === 'rust' || language === 'go') return extractBraceLanguage(language, source, relPath);
  if (language === 'sql') return extractSql(source, relPath);
  if (language === 'json' || language === 'toml' || language === 'yaml') return extractData(language, source, relPath);
  return { nodes: [], imports: [], refs: [] };
}

module.exports = { parse };
