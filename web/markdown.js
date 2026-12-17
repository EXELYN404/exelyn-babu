// Markdown + syntax highlighting + diff renderer for the EXELYN chat.

const LANG_ALIASES = {
  js: 'js', javascript: 'js', mjs: 'js', cjs: 'js', jsx: 'js',
  ts: 'ts', typescript: 'ts', tsx: 'ts',
  json: 'json', jsonc: 'json',
  py: 'py', python: 'py',
  sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh',
  html: 'html', xml: 'html', svg: 'html',
  css: 'css', scss: 'css',
  scad: 'scad', openscad: 'scad',
  glsl: 'glsl', wgsl: 'glsl',
  diff: 'diff', patch: 'diff',
  md: 'md', markdown: 'md',
  yml: 'yaml', yaml: 'yaml',
  sql: 'sql', go: 'go', rs: 'rs', rust: 'rs', java: 'java', c: 'c', cpp: 'c',
  toml: 'toml', ini: 'toml',
};

const KEYWORDS = {
  js: 'const let var function return if else for while do class new import from export default async await try catch finally throw typeof instanceof of in switch case break continue this null undefined true false extends super yield delete void static get set',
  ts: 'const let var function return if else for while do class new import from export default async await try catch finally throw typeof instanceof of in switch case break continue this null undefined true false extends super yield delete void interface type enum implements public private protected readonly namespace declare as satisfies',
  py: 'def class return if elif else for while in not and or import from as try except finally raise with lambda yield global nonlocal pass break continue None True False self async await del assert is',
  sh: 'if then else elif fi for while do done case esac function return export local echo cd mkdir rm cp mv cat grep sed awk curl npm node git sudo chmod chown touch source exit set',
  c: 'int float double char void struct class public private protected return if else for while do switch case break continue const static new delete include define typedef namespace using template virtual override nullptr true false',
  go: 'package import func return if else for range switch case break continue type struct interface map chan defer go select nil true false var const',
  rs: 'fn let mut pub use mod struct enum impl trait match if else for while loop return self Self true false const static async await move where',
  sql: 'select from where insert into values update set delete create table alter drop join left right inner outer on group by order limit offset as and or not null primary key foreign references index',
  scad: 'module function if else for let each true false include use cube sphere cylinder translate rotate scale union difference intersection hull minkowski linear_extrude rotate_extrude polygon circle square',
};

const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');

function tokenize(code, lang) {
  const family = LANG_ALIASES[lang] || '';
  const kw = KEYWORDS[family] ? KEYWORDS[family].split(' ') : [];
  const parts = [];
  if (family === 'html') parts.push('<!--[\\s\\S]*?-->');
  if (family === 'css' || family === 'js' || family === 'ts' || family === 'c' || family === 'go' || family === 'rs' || family === 'java' || family === 'glsl') {
    parts.push('/\\*[\\s\\S]*?\\*/', '\\/\\/[^\\n]*');
  }
  if (family === 'py' || family === 'sh' || family === 'yaml' || family === 'toml') parts.push('#[^\\n]*');
  if (family === 'sql') parts.push('--[^\\n]*');
  parts.push(
    '"(?:\\\\.|[^"\\\\\\n])*"',
    "'(?:\\\\.|[^'\\\\\\n])*'",
    '`(?:\\\\.|[^`\\\\])*`',
    '\\b\\d+(?:\\.\\d+)?\\b',
    '\\b(?:[A-Za-z_$][\\w$]*)\\s*(?=\\()',
  );
  if (kw.length) parts.push(`\\b(?:${kw.join('|')})\\b`);
  const rx = new RegExp(parts.join('|'), 'g');
  let out = '';
  let last = 0;
  let match = rx.exec(code);
  while (match) {
    out += escapeHtml(code.slice(last, match.index));
    const token = match[0];
    let cls = 'tk-var';
    if (/^(\/\*|\/\/|#|--|<!--)/.test(token)) cls = 'tk-com';
    else if (/^["'`]/.test(token)) cls = 'tk-str';
    else if (/^\d/.test(token)) cls = 'tk-num';
    else if (kw.includes(token.trim())) cls = 'tk-kw';
    else if (/\(\s*$/.test(token)) cls = 'tk-fn';
    out += `<span class="${cls}">${escapeHtml(token)}</span>`;
    last = match.index + token.length;
    match = rx.exec(code);
  }
  out += escapeHtml(code.slice(last));
  return out;
}

function renderDiff(code) {
  const lines = code.split('\n').map((line) => {
    let cls = 'df-ctx';
    if (/^\+{3}|^-{3}/.test(line)) cls = 'df-meta';
    else if (/^@@/.test(line)) cls = 'df-hunk';
    else if (/^\+/.test(line)) cls = 'df-add';
    else if (/^-/.test(line)) cls = 'df-del';
    else if (/^(diff|index|---|\+\+\+)/.test(line)) cls = 'df-meta';
    return `<span class="df-line ${cls}">${escapeHtml(line) || ' '}</span>`;
  });
  const added = (code.match(/^\+[^+]/gm) || []).length;
  const removed = (code.match(/^-[^-]/gm) || []).length;
  return { html: lines.join(''), added, removed };
}

function looksLikeDiff(code) {
  return /^(diff --git|@@ |--- |\+\+\+ )/m.test(code) || /^\+[^+]/m.test(code) && /^-[^-]/m.test(code);
}

export function codeBlock(code, rawLang) {
  const lang = String(rawLang || '').toLowerCase();
  const isDiff = lang === 'diff' || lang === 'patch' || (!lang && looksLikeDiff(code));
  let body;
  let meta = lang ? `<span class="cl-lang">${escapeHtml(lang)}</span>` : '<span class="cl-lang">text</span>';
  if (isDiff) {
    const diff = renderDiff(code);
    body = `<div class="diff">${diff.html}</div>`;
    meta = `<span class="cl-lang">diff</span><span class="cl-stat"><i class="add">+${diff.added}</i><i class="del">-${diff.removed}</i></span>`;
  } else {
    body = `<pre><code class="hl">${tokenize(code, lang)}</code></pre>`;
  }
  return `<div class="code-block" data-lang="${escapeHtml(lang)}"><div class="cl-head">${meta}<button class="copy" type="button">COPY</button></div>${body}</div>`;
}

function inline(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, '<code class="ic">$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  return out;
}

function tableFrom(lines) {
  const rows = lines.map((line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()));
  const head = rows[0];
  const body = rows.slice(2);
  const headHtml = `<tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr>`;
  const bodyHtml = body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('');
  return `<div class="tbl-wrap"><table><thead>${headHtml}</thead><tbody>${bodyHtml}</tbody></table></div>`;
}

export function renderMarkdown(source) {
  const text = String(source || '').replace(/\r\n/g, '\n');
  const blocks = [];
  const stashed = text.replace(/```([\w+-]*)[ \t]*\n?([\s\S]*?)```/g, (_, lang, code) => {
    blocks.push(codeBlock(code.replace(/\n$/, ''), lang));
    return `\u0000B${blocks.length - 1}\u0000`;
  });

  const lines = stashed.split('\n');
  const out = [];
  let list = null;
  let quote = [];
  let tableBuf = [];

  const flushList = () => {
    if (!list) return;
    out.push(`</${list}>`);
    list = null;
  };
  const flushQuote = () => {
    if (!quote.length) return;
    out.push(`<blockquote>${quote.map((q) => `<p>${inline(q)}</p>`).join('')}</blockquote>`);
    quote = [];
  };
  const flushTable = () => {
    if (!tableBuf.length) return;
    if (tableBuf.length >= 2) out.push(tableFrom(tableBuf));
    else out.push(`<p>${inline(tableBuf[0])}</p>`);
    tableBuf = [];
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const blockMatch = line.match(/^\u0000B(\d+)\u0000$/);
    if (blockMatch) {
      flushList(); flushQuote(); flushTable();
      out.push(blocks[Number(blockMatch[1])]);
      continue;
    }
    if (/^\|.*\|$/.test(line)) {
      flushList(); flushQuote();
      tableBuf.push(line);
      continue;
    }
    flushTable();

    if (!line.trim()) { flushList(); flushQuote(); continue; }

    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      flushList(); flushQuote();
      const level = Math.min(4, heading[1].length + 1);
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      flushList(); flushQuote();
      out.push('<hr />');
      continue;
    }
    const bq = line.match(/^>\s?(.*)$/);
    if (bq) { flushList(); quote.push(bq[1]); continue; }

    const task = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/);
    if (task) {
      if (list !== 'ul') { flushList(); out.push('<ul class="tasks">'); list = 'ul'; }
      out.push(`<li><span class="chk ${task[1].toLowerCase() === 'x' ? 'on' : ''}"></span>${inline(task[2])}</li>`);
      continue;
    }
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      if (list !== 'ul') { flushList(); out.push('<ul>'); list = 'ul'; }
      out.push(`<li>${inline(bullet[1])}</li>`);
      continue;
    }
    const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ordered) {
      if (list !== 'ol') { flushList(); out.push('<ol>'); list = 'ol'; }
      out.push(`<li>${inline(ordered[1])}</li>`);
      continue;
    }
    flushList();
    if (quote.length) flushQuote();
    out.push(`<p>${inline(line)}</p>`);
  }
  flushList(); flushQuote(); flushTable();
  return out.join('');
}
