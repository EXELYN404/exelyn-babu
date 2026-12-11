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
  `(\\/\\/[^\\n]*|#[^\\n]*|--[^\\n]*|"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`|\\b(?:${KEYWORD_PATTERN})\\b|\\b\\d+(?:\\.\\d+)?\\b|[{}()\\[\\];,])`,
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

function codeTokenStyle(token) {
  if (/^\/\/|^#|^--/.test(token)) return c.faint(token);
  if (/^["'`]/.test(token)) return c.success(token);
  if (/^\d/.test(token)) return c.brandAlt(token);
  if (CODE_KEYWORDS.has(token)) return c.brand(token);
  return c.muted(token);
}

function highlightCodeLine(line, lang) {
  const source = String(line == null ? '' : line);
  if (lang === 'diff') {
    if (source.startsWith('+')) return c.success(source);
    if (source.startsWith('-')) return c.error(source);
    if (source.startsWith('@@')) return c.brandAlt(source);
    return c.muted(source);
  }
  return source
    .split(TOKEN_PATTERN)
    .map((part, index) => {
      if (!part) return '';
      return index % 2 === 0 ? c.accent(part) : codeTokenStyle(part);
    })
    .join('');
}

module.exports = { highlightCodeLine, detectLanguage, CODE_KEYWORDS };
