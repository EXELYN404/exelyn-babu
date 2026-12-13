'use strict';

const path = require('path');
const { c } = require('../tui/theme');

const CODE_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'class', 'new',
  'import', 'from', 'export', 'default', 'async', 'await', 'try', 'catch', 'throw', 'finally',
  'def', 'lambda', 'None', 'True', 'False', 'and', 'or', 'not', 'in', 'is', 'with', 'as',
  'elif', 'except', 'raise', 'yield', 'global', 'nonlocal', 'pass', 'break', 'continue',
  'match', 'case', 'struct', 'impl', 'pub', 'use', 'mod', 'fn', 'mut', 'type', 'interface',
  'extends', 'implements', 'public', 'private', 'protected', 'static', 'final', 'void',
  'int', 'str', 'float', 'bool', 'list', 'dict', 'set', 'tuple', 'self', 'this', 'super',
  'null', 'undefined', 'true', 'false', 'nil', 'package', 'func', 'go', 'defer', 'chan',
  'select', 'switch', 'echo', 'cd', 'npm', 'npx', 'node', 'git', 'sudo', 'curl', 'bash',
  'sh', 'fi', 'then', 'do', 'done', 'foreach', 'echo',
]);

const KEYWORD_PATTERN = [...CODE_KEYWORDS].sort((a, b) => b.length - a.length).join('|');
const TOKEN_PATTERN = new RegExp(
  [
    '(?<comment>\\/\\/[^\\n]*|#[^\\n]*|--[^\\n]*)',
    '(?<string>"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'|`(?:\\\\.|[^`\\\\])*`)',
    `(?<keyword>\\b(?:${KEYWORD_PATTERN})\\b)`,
    '(?<func>\\b[A-Za-z_$][\\w$]*(?=\\s*\\())',
    '(?<number>\\b\\d+(?:\\.\\d+)?\\b)',
    '(?<type>\\b[A-Z][A-Za-z0-9_]*\\b)',
    '(?<operator>[+\\-*/%=<>!&|^~?:]+)',
    '(?<punctuation>[{}()\\[\\];,])',
  ].join('|'),
  'g'
);

const LANGUAGES = {
  '.py': 'python',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.json': 'json',
  '.jsonc': 'json',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'bash',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
  '.scss': 'css',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.php': 'php',
  '.rb': 'ruby',
  '.sql': 'sql',
  '.md': 'markdown',
};

function detectLanguage(file) {
  return LANGUAGES[path.extname(String(file || '')).toLowerCase()] || '';
}

function tokenStyle(token, group) {
  if (group === 'comment') return c.syntaxComment(token);
  if (group === 'string') return c.syntaxString(token);
  if (group === 'keyword') return c.syntaxKeyword(token);
  if (group === 'func') return c.syntaxFunction(token);
  if (group === 'number') return c.syntaxNumber(token);
  if (group === 'type') return c.syntaxType(token);
  if (group === 'operator') return c.syntaxOperator(token);
  if (group === 'punctuation') return c.syntaxPunctuation(token);
  return c.syntaxPunctuation(token);
}

function highlightCodeLine(line, lang) {
  const source = String(line == null ? '' : line);
  if (lang === 'diff') {
    if (source.startsWith('+++') || source.startsWith('---')) return c.diffContext(source);
    if (source.startsWith('+')) return c.diffAdded(source);
    if (source.startsWith('-')) return c.diffRemoved(source);
    if (source.startsWith('@@')) return c.diffContext(source);
    return c.syntaxPunctuation(source);
  }
  let output = '';
  let cursor = 0;
  TOKEN_PATTERN.lastIndex = 0;
  let match;
  while ((match = TOKEN_PATTERN.exec(source))) {
    if (match.index > cursor) output += c.syntaxPunctuation(source.slice(cursor, match.index));
    const groups = match.groups || {};
    const kind = Object.keys(groups).find((key) => groups[key] !== undefined);
    output += tokenStyle(match[0], kind);
    cursor = TOKEN_PATTERN.lastIndex;
  }
  if (cursor < source.length) output += c.syntaxPunctuation(source.slice(cursor));
  return output || c.syntaxPunctuation(source);
}

module.exports = { highlightCodeLine, detectLanguage, CODE_KEYWORDS };
