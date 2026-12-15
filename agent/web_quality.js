'use strict';

/* global document, window, getComputedStyle, CSS */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { redactSecrets } = require('../utils/redact');

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(__dirname, '..');
const SOURCE_EXT = new Set(['.html', '.htm', '.css', '.scss', '.sass', '.less', '.js', '.jsx', '.ts', '.tsx', '.vue', '.svelte', '.astro', '.mdx']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', '.nuxt', '.svelte-kit', 'dist', 'build', 'coverage', '.expo', 'vendor', '.cache', 'out']);
const SKIP_FILE = /(?:^|[/\\])(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|.*\.min\.(?:js|css))$/i;
const TEST_FILE = /(?:\.test|\.spec)\.[^.]+$|(?:^|[/\\])(?:__tests__|tests?|fixtures?)[/\\]/i;

const WEB_TASK = /\b(?:website|web app|webapp|frontend|front-end|landing page|landing|dashboard|ui|ux|antarmuka|tampilan|design system|desain sistem|tailwind|react|next\.?js|vue|svelte|astro|html|css|scss|komponen|component|responsive|mobile.first|a11y|aksesibilitas|accessibility|seo|anti.slop|anti slop|hallmark|impeccable|taste|figma|wireframe|prototype|mockup|halaman|page)\b/i;
const WEB_BUILD = /\b(?:buat|buatkan|bikin|bikinkan|bangun|bangunkan|create|build|redesign|desain ulang|rombak|perbaiki|fix|ubah|ubah tampilan|tambah|tambahkan|polish|restyle|style|implement|implementasikan|kerjakan|lanjutkan|review|audit|critique|kritik)\b/i;
const WEB_QUESTION = /^(?:apa|apakah|bagaimana|gimana|kenapa|mengapa|jelaskan|ceritakan|what|how|why|explain|tell me)\b/i;
const WEB_AUDIT_TOOLS = new Set(['web_audit', 'web_verify', 'browser_screenshot', 'browser_assert']);
const HIGH_WEIGHT = 15;
const MEDIUM_WEIGHT = 6;
const LOW_WEIGHT = 2;

function isWebTask(input) {
  return WEB_TASK.test(String(input || ''));
}

function isWebBuildTask(input) {
  const text = String(input || '').trim();
  if (!text || !isWebTask(text)) return false;
  if (WEB_QUESTION.test(text) && !WEB_BUILD.test(text)) return false;
  return WEB_BUILD.test(text);
}

function isQuestionOnly(input) {
  const text = String(input || '').trim();
  return Boolean(text && WEB_QUESTION.test(text) && !WEB_BUILD.test(text));
}

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function exists(root, file) {
  try { return fs.existsSync(path.join(root, file)); } catch { return false; }
}

function detectStack(root) {
  const pkg = readJson(path.join(root, 'package.json'), {});
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const frameworks = [];
  if (deps.next) frameworks.push('Next.js');
  else if (deps.nuxt) frameworks.push('Nuxt');
  else if (deps.react) frameworks.push('React');
  else if (deps.vue) frameworks.push('Vue');
  else if (deps.svelte) frameworks.push('Svelte');
  else if (deps.astro) frameworks.push('Astro');
  else if (deps.angular || deps['@angular/core']) frameworks.push('Angular');
  if (deps.tailwindcss) frameworks.push('Tailwind CSS');
  if (deps.vite) frameworks.push('Vite');
  if (deps.typescript) frameworks.push('TypeScript');
  if (deps.express) frameworks.push('Express');
  return {
    name: String(pkg.name || path.basename(root) || 'project'),
    version: String(pkg.version || ''),
    frameworks,
    scripts: pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {},
    hasPackage: Boolean(pkg && Object.keys(pkg).length),
  };
}

function walk(root, options = {}) {
  const maxFiles = Math.max(1, Math.min(5000, Number(options.maxFiles) || 1200));
  const maxBytes = Math.max(1024, Math.min(2 * 1024 * 1024, Number(options.maxBytes) || 300 * 1024));
  const includeTests = options.includeTests === true;
  const files = [];
  const visit = (dir) => {
    if (files.length >= maxFiles) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      if (entry.name.startsWith('.') && entry.name !== '.well-known') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        visit(full);
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (!SOURCE_EXT.has(ext) || SKIP_FILE.test(full)) continue;
      if (!includeTests && TEST_FILE.test(full)) continue;
      try {
        const stat = fs.statSync(full);
        if (!stat.isFile() || stat.size > maxBytes) continue;
        files.push({ file: full, relative: path.relative(root, full).replace(/\\/g, '/'), size: stat.size });
      } catch {}
    }
  };
  visit(root);
  return files;
}

function lineAt(text, index) {
  return String(text || '').slice(0, Math.max(0, index)).split('\n').length;
}

function finding(file, line, severity, category, rule, message, evidence = '') {
  return {
    file,
    line: Number(line) || 0,
    severity,
    category,
    rule,
    message,
    evidence: redactSecrets(String(evidence || '').replace(/\s+/g, ' ').trim().slice(0, 240)),
  };
}

function addMatches(findings, file, text, regex, severity, category, rule, message) {
  const source = String(text || '');
  const global = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
  let match;
  while ((match = global.exec(source)) && findings.length < 250) {
    const line = lineAt(source, match.index);
    findings.push(finding(file, line, severity, category, rule, message, match[0]));
    if (match[0] === '') global.lastIndex += 1;
  }
}

const SECRET_VALUE = /\b(?:api[_-]?key|secret|token|password|passwd|private[_-]?key)\b\s*[:=]\s*['"`][^'"`]{16,}['"`]/i;
const CLIENT_SECRET = /\b(?:NEXT_PUBLIC|VITE|REACT_APP|PUBLIC)_[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PRIVATE|KEY)\b\s*[:=]\s*['"`]?[A-Za-z0-9_./+=-]{12,}/i;

function scanFile(root, item, findings) {
  let text;
  try { text = fs.readFileSync(item.file, 'utf8'); } catch { return; }
  const file = item.relative;
  const ext = path.extname(file).toLowerCase();
  const markup = ['.html', '.htm', '.jsx', '.tsx', '.vue', '.svelte', '.astro', '.mdx'].includes(ext);
  const style = ['.css', '.scss', '.sass', '.less', '.vue', '.svelte', '.astro'].includes(ext);

  addMatches(findings, file, text, /\bdangerouslySetInnerHTML\b|\bv-html\b|\.innerHTML\s*=|document\.write\s*\(/i, 'high', 'security', 'unsafe-html', 'Raw HTML without sanitization can become XSS.');
  addMatches(findings, file, text, /\beval\s*\(|new\s+Function\s*\(/i, 'high', 'security', 'dynamic-code', 'Dynamic code evaluation risks arbitrary execution.');
  addMatches(findings, file, text, /target\s*=\s*["']_blank["'](?![^>]*rel\s*=\s*["'][^"']*noopener)/i, 'medium', 'security', 'blank-noopener', 'links with target=_blank should use rel="noopener noreferrer".');
  addMatches(findings, file, text, /(?:href|src|action)\s*=\s*["']http:\/\//i, 'medium', 'security', 'insecure-url', 'Use HTTPS for resources and forms.');
  addMatches(findings, file, text, CLIENT_SECRET, 'high', 'security', 'client-secret', 'Sensitive values must not enter the client bundle.');
  addMatches(findings, file, text, SECRET_VALUE, 'high', 'security', 'hardcoded-secret', 'A secret appears hardcoded in frontend source.');
  addMatches(findings, file, text, /\blocalStorage\.(?:setItem|getItem)\s*\(\s*['"`](?:token|access_token|refresh_token|jwt|auth)['"`]/i, 'medium', 'security', 'token-storage', 'tokens in localStorage are vulnerable to XSS; consider HttpOnly cookies.');

  if (markup) {
    addMatches(findings, file, text, /<img\b(?![^>]*\balt\s*=)[^>]*>/gi, 'high', 'accessibility', 'img-alt', 'every <img> requires meaningful alt text (or alt="" if decorative).');
    addMatches(findings, file, text, /<input\b(?![^>]*(?:aria-label|aria-labelledby|id\s*=\s*["'][^"']+["']))[^>]*>/gi, 'medium', 'accessibility', 'input-label', 'input requires label or aria-label.');
    addMatches(findings, file, text, /<button\b(?![^>]*(?:aria-label|aria-labelledby|title\s*=\s*["'][^"']+["']))[^>]*>\s*<\/button>/gi, 'high', 'accessibility', 'button-name', 'a button without an accessible name cannot be used by a screen reader.');
    addMatches(findings, file, text, /<a\b(?![^>]*(?:aria-label|aria-labelledby|title\s*=\s*["'][^"']+["']))[^>]*>\s*<\/a>/gi, 'medium', 'accessibility', 'link-name', 'link without text/accessible name.');
    addMatches(findings, file, text, /<html\b(?![^>]*\blang\s*=)[^>]*>/gi, 'medium', 'accessibility', 'html-lang', 'the HTML document requires a lang attribute.');
    addMatches(findings, file, text, /href\s*=\s*["']#["']/i, 'medium', 'ux', 'dead-link', 'Dead link (#) does nothing.');
    addMatches(findings, file, text, /onClick\s*=\s*\{\s*\(\s*\)\s*=>\s*\{\s*\}\s*\}/i, 'medium', 'ux', 'inert-handler', 'An empty handler makes a visible control inactive.');
    addMatches(findings, file, text, /\b(?:lorem ipsum|via\.placeholder|placehold\.co|placekitten|dummyimage)\b/i, 'high', 'anti-slop', 'placeholder-content', 'Placeholder or Lorem ipsum content must not be sent as final UI.');
    addMatches(findings, file, text, /(?:99\.9%|10x faster|50k\+|100k\+|trusted by \d)/i, 'low', 'anti-slop', 'vanity-metric', 'Metrics without visible sources look like empty marketing claims.');
    addMatches(findings, file, text, /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, 'medium', 'anti-slop', 'emoji-icon', 'Emoji as UI icons are not consistent vector icons.');
  }

  if (style || markup) {
    addMatches(findings, file, text, /transition\s*:\s*all\b|transition-all\b/i, 'medium', 'anti-slop', 'transition-all', 'Avoid transition: all; animate specific properties.');
    addMatches(findings, file, text, /outline\s*:\s*(?:none|0)\b/i, 'high', 'accessibility', 'focus-removed', 'Do not remove outlines without a :focus-visible replacement.');
    addMatches(findings, file, text, /overflow-x\s*:\s*hidden\b|100vw\b/i, 'medium', 'responsive', 'viewport-overflow', 'Use overflow-x: clip and avoid 100vw to prevent horizontal overflow.');
    addMatches(findings, file, text, /(?:from|via|to)-(?:purple|indigo|violet|fuchsia)-\d{3}|(?:#(?:8b5cf6|7c3aed|6366f1|4f46e5|a855f7|d946ef))/i, 'medium', 'anti-slop', 'purple-gradient', 'Gradient ungu/biru is default AI that generik; select palet that disengaja.');
    addMatches(findings, file, text, /linear-gradient\s*\([^)]*(?:purple|indigo|violet|#8b5cf6|#6366f1)/i, 'medium', 'anti-slop', 'purple-gradient', 'Gradient dekoratif ungu/biru is wrong satu tanda UI generik.');
    addMatches(findings, file, text, /(?:border-radius|rounded)[^;\n]{0,40}(?:9999px|full)[^;\n]{0,40}(?:border-radius|rounded)/i, 'low', 'anti-slop', 'nested-radius', 'Nested radii without a visible calculation are unintentional.');
  }

  if (style && !/@media\b|@container\b/i.test(text) && /(?:width|padding|font-size)\s*:/i.test(text)) {
    findings.push(finding(file, 1, 'low', 'responsive', 'no-responsive-rule', 'CSS has no media or container query; verify the layout at 390 px.'));
  }
  if ((style || markup) && /(?:animation|transition)\s*:/i.test(text) && !/prefers-reduced-motion/i.test(text)) {
    findings.push(finding(file, 1, 'medium', 'accessibility', 'no-reduced-motion', 'animation/transisi requires fallback prefers-reduced-motion.'));
  }
  if (markup && /<h[1-6]\b/i.test(text)) {
    const levels = [...text.matchAll(/<h([1-6])\b/gi)].map((match) => Number(match[1]));
    for (let index = 1; index < levels.length; index += 1) {
      if (levels[index] - levels[index - 1] > 1) {
        findings.push(finding(file, lineAt(text, text.search(/<h[1-6]\b/i)), 'low', 'accessibility', 'heading-skip', `Heading jumps from h${levels[index - 1]} to h${levels[index]}.`));
        break;
      }
    }
  }
  if (markup && /<form\b/i.test(text) && !/(?:loading|submitting|disabled|error|invalid)/i.test(text)) {
    findings.push(finding(file, 1, 'low', 'ux', 'form-states', 'Form not yet menunjukkan state loading/error/disabled that eksplisit.'));
  }
}

function summarize(findings) {
  const counts = { high: 0, medium: 0, low: 0 };
  for (const item of findings) counts[item.severity] = (counts[item.severity] || 0) + 1;
  const score = Math.max(0, Math.min(100, 100 - counts.high * HIGH_WEIGHT - counts.medium * MEDIUM_WEIGHT - counts.low * LOW_WEIGHT));
  return {
    counts,
    score,
    blocking: findings.filter((item) => item.severity === 'high'),
    warnings: findings.filter((item) => item.severity !== 'high'),
  };
}

function readSource(item) {
  try { return fs.readFileSync(item.file, 'utf8'); } catch { return ''; }
}

function designFindings(files, findings) {
  const styles = files.filter((item) => /\.(?:css|scss|sass|less)$/i.test(item.relative));
  const markup = files.filter((item) => /\.(?:jsx|tsx|html|vue|svelte|astro)$/i.test(item.relative));
  const css = styles.map(readSource).join('\n');
  const html = markup.map(readSource).join('\n');
  const first = styles[0]?.relative || markup[0]?.relative || 'src/styles.css';
  const add = (rule, message) => findings.push(finding(first, 1, 'high', 'anti-slop', rule, message));

  if (!css) return;
  const hasDisplayType = /(?:font-family\s*:[^;]*(?:serif|georgia|palatino|iowan|garamond|baskerville|playfair|merriweather|var\(--serif\)|mono|var\(--mono\)))/i.test(css)
    || /(?:h1|\.page-title|\.display)[^{]*\{[^}]*(?:font-family|font-weight\s*:\s*[5-9]00)/i.test(css);
  if (!hasDisplayType) {
    add('design-display-type', 'Redesign has no display/serif/mono typographic voice; system-ui body text alone reads as a default template.');
  }
  const titleRules = [...css.matchAll(/(?:\.page-title|\.hero-title|\.display|h1)[^{]*\{([^}]*)\}/gi)].map((match) => match[1]);
  const titleText = titleRules.join('\n');
  const titleSizes = [...titleText.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gi)].map((match) => Number(match[1]));
  const hasFluidTitle = /clamp\(|font-size\s*:\s*(?:[4-9]\d|\d{3,})px/i.test(titleText);
  if (!hasFluidTitle && (!titleSizes.length || Math.max(...titleSizes) < 32)) {
    add('design-flat-hierarchy', 'Page title is small or fixed; a redesign needs a deliberate display scale (clamp or >=32px).');
  }
  const cardRule = css.match(/\.card[^{]*\{([^}]*)\}/i);
  const statRule = css.match(/\.stat-card[^{]*\{([^}]*)\}/i);
  const defaultCard = (block) => Boolean(block && /(?:border-radius\s*:\s*[4-9]px|border-radius\s*:\s*(?:0\.5|0\.75|1)rem)/i.test(block) && /background\s*:\s*#fff(?:fff)?\b/i.test(block));
  if (defaultCard(cardRule && cardRule[1]) || defaultCard(statRule && statRule[1])) {
    add('design-default-cards', 'Uniform rounded white cards are the default dashboard template; use a deliberate surface system instead.');
  }
  if (/(?:#2563eb|#3b82f6)/i.test(css) && /(?:#f3f4f6|#e5e7eb|#111827)/i.test(css)) {
    add('design-template-palette', 'Blue/gray Tailwind default palette is a template signature; choose an intentional palette.');
  }
  if (!/--[a-z0-9-]+\s*:/i.test(css)) {
    add('design-no-tokens', 'No CSS custom properties; the redesign has no reusable design tokens.');
  }
  if (!/(?:border-radius\s*:\s*0|border-radius\s*:\s*2px|border-top\s*:\s*[23]px|border-bottom\s*:\s*[23]px)/i.test(css) && !/(?:grid-template-columns|gap\s*:)/i.test(css)) {
    add('design-no-structure', 'No strong rule, grid, or spacing structure beyond default cards.');
  }
  const used = new Set();
  for (const match of html.matchAll(/className\s*=\s*["'`]([^"'`]+)["'`]/g)) {
    for (const token of match[1].split(/\s+/)) if (token && !token.includes('{') && !token.includes('$')) used.add(token);
  }
  for (const match of html.matchAll(/class\s*=\s*["'`]([^"'`]+)["'`]/g)) {
    for (const token of match[1].split(/\s+/)) if (token) used.add(token);
  }
  const styled = new Set([...css.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((match) => match[1]));
  const critical = ['container', 'nav', 'card', 'stats-grid', 'stat-card', 'task-list', 'task-item', 'btn', 'filter-bar', 'form-group', 'page-title', 'empty-state', 'alert', 'link'];
  const missing = critical.filter((name) => used.has(name) && !styled.has(name));
  if (missing.length) {
    add('design-selector-coverage', `Redesign CSS does not target the app's real classes: ${missing.join(', ')}. Style the markup that exists instead of inventing a parallel class system.`);
  }
  const navRule = (css.match(/\.nav\s*\{([^}]*)\}/i) || [])[1] || '';
  const navChild = (css.match(/\.nav\s*>\s*span:not\(:first-child\)[^{]*\{([^}]*)\}/i) || [])[1] || '';
  if (navRule && !/(?:gap|column-gap)\s*:/i.test(navRule) && !/margin-left\s*:/i.test(navChild)) {
    add('design-nav-spacing', 'Nav items have no gap or margin-left rule; the brand, account email, and logout control can run together. Add deliberate spacing.');
  }
  return { hasDisplayType, titleText, cssLength: css.length, markupLength: html.length, missing };
}

function crossFileFindings(files, stack, findings) {
  if (stack.frameworks.some((name) => /Tailwind|React|Vue|Svelte|Astro|Angular|Next|Nuxt/i.test(name))) return;
  const htmlFiles = files.filter((item) => /\.html?$/i.test(item.file));
  const cssFiles = files.filter((item) => /\.(?:css|scss|sass|less)$/i.test(item.file));
  if (!htmlFiles.length || !cssFiles.length) return;
  const css = cssFiles.map((item) => {
    try { return fs.readFileSync(item.file, 'utf8'); } catch { return ''; }
  }).join('\n');
  const selectors = new Set([...css.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((match) => match[1]));
  const used = new Map();
  for (const item of htmlFiles) {
    let text;
    try { text = fs.readFileSync(item.file, 'utf8'); } catch { continue; }
    for (const match of text.matchAll(/\bclass\s*=\s*["']([^"']+)["']/gi)) {
      const line = lineAt(text, match.index);
      for (const cls of match[1].split(/\s+/)) {
        if (!cls || cls.includes('{') || cls.includes('$') || /^(?:js-|is-|has-)/.test(cls)) continue;
        if (!used.has(cls)) used.set(cls, { file: item.relative, line });
      }
    }
  }
  const missing = [...used.entries()].filter(([cls]) => !selectors.has(cls));
  if (missing.length) {
    const sample = missing.slice(0, 8).map(([cls, at]) => `.${cls} (${at.file}:${at.line})`).join(', ');
    findings.push(finding(missing[0][1].file, missing[0][1].line, 'high', 'visual', 'unstyled-class', `${missing.length} class dipakai di HTML tetapi tidak punya aturan CSS: ${sample}.`, sample));
  }
  for (const item of htmlFiles) {
    let text;
    try { text = fs.readFileSync(item.file, 'utf8'); } catch { continue; }
    const hero = text.match(/<([a-z0-9]+)\b[^>]*class\s*=\s*["'][^"']*\bhero\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i);
    if (!hero) continue;
    if (!/<(?:img|svg|canvas|video|picture|iframe|table)\b|data-visual|data-product-ui|app-frame|hero-produk/i.test(hero[2])) {
      findings.push(finding(item.relative, lineAt(text, hero.index), 'medium', 'visual', 'hero-no-visual', 'Hero hanya teks tanpa visual produk; halaman software harus menunjukkan UI atau produk nyata.', 'hero'));
    }
  }
}

function audit(root = ROOT, options = {}) {
  const base = path.resolve(root || ROOT);
  const stack = detectStack(base);
  const files = walk(base, options);
  const findings = [];
  for (const item of files) scanFile(base, item, findings);
  crossFileFindings(files, stack, findings);
  const design = options.design === true;
  if (design) designFindings(files, findings);
  const seen = new Set();
  const unique = findings.filter((item) => {
    const key = `${item.file}:${item.line}:${item.rule}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const summary = summarize(unique);
  return {
    ok: summary.blocking.length === 0,
    root: base,
    stack,
    files: files.length,
    findings: unique,
    counts: summary.counts,
    score: summary.score,
    design,
    blocking: summary.blocking,
    warnings: summary.warnings,
    summary: unique.length
      ? `${unique.length} temuan (${summary.counts.high} high, ${summary.counts.medium} medium, ${summary.counts.low} low) · skor ${summary.score}/100`
      : `Tidak ada temuan statis di ${files.length} file.`,
  };
}

function format(report) {
  if (!report) return 'Web audit not available.';
  const lines = [
    `WEB AUDIT  ${report.ok ? 'PASSED' : 'NEEDS WORK'} · score ${report.score}/100`,
    `Stack     ${report.stack.frameworks.length ? report.stack.frameworks.join(' · ') : 'not detected'} · ${report.files} file`,
    `Summary   ${report.summary}`,
  ];
  const groups = new Map();
  for (const item of report.findings || []) {
    const key = `${item.severity}|${item.category}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  for (const key of [...groups.keys()].sort()) {
    const [severity, category] = key.split('|');
    lines.push('', `${severity.toUpperCase()} · ${category}`);
    for (const item of groups.get(key).slice(0, 30)) {
      lines.push(`- ${item.file}:${item.line} [${item.rule}] ${item.message}${item.evidence ? ` (${item.evidence})` : ''}`);
    }
  }
  if (!report.findings?.length) lines.push('', 'No pola berisiko that terdeteksi.');
  lines.push('', 'Next steps: fix high-severity findings, verify layout at 390/768/1440 px, then run web_verify on the dev-server URL if available.');
  return lines.join('\n');
}

function contextFiles(root) {
  const candidates = [
    'package.json', 'index.html', 'vite.config.js', 'vite.config.ts', 'next.config.js', 'next.config.mjs',
    'tailwind.config.js', 'tailwind.config.ts', 'postcss.config.js', 'src/main.jsx', 'src/main.tsx',
    'src/App.jsx', 'src/App.tsx', 'src/App.vue', 'src/App.svelte', 'src/index.css', 'src/globals.css',
    'src/styles.css', 'app/layout.tsx', 'app/layout.jsx', 'app/page.tsx', 'app/page.jsx', 'pages/index.js',
    'pages/index.tsx', 'src/index.html', 'public/index.html',
  ];
  const found = candidates.filter((file) => exists(root, file));
  for (const dir of ['', 'src', 'app', 'styles']) {
    let entries;
    try { entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (found.length >= 18) break;
      if (!entry.isFile() || !/\.(?:css|scss|sass|less|html|jsx?|tsx?|vue|svelte|astro)$/i.test(entry.name)) continue;
      const file = dir ? `${dir}/${entry.name}` : entry.name;
      if (!found.includes(file)) found.push(file);
    }
  }
  return found.slice(0, 20);
}

function listRoutes(root) {
  const roots = ['app', 'pages', 'src/pages', 'src/routes', 'routes'];
  const routes = [];
  for (const dir of roots) {
    const base = path.join(root, dir);
    let entries;
    try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (routes.length >= 30) break;
      if (entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
      if (entry.isDirectory()) routes.push(`/${dir}/${entry.name}`);
      else if (/\.(?:jsx?|tsx?|vue|svelte|astro)$/i.test(entry.name) && !/^(?:layout|_app|_document)\./i.test(entry.name)) {
        routes.push(`/${dir}/${entry.name.replace(/\.(?:jsx?|tsx?|vue|svelte|astro)$/i, '')}`);
      }
    }
  }
  return [...new Set(routes)].slice(0, 20);
}

function componentFiles(root) {
  const dirs = ['src/components', 'components', 'src/ui', 'ui', 'app/components'];
  const files = [];
  for (const dir of dirs) {
    let entries;
    try { entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (files.length >= 24) break;
      if (entry.isFile() && /\.(?:jsx?|tsx?|vue|svelte|astro)$/i.test(entry.name)) files.push(`${dir}/${entry.name}`);
    }
  }
  return files;
}

function contextBlock(root, input = '') {
  const base = path.resolve(root || ROOT);
  const stack = detectStack(base);
  const files = contextFiles(base);
  const routes = listRoutes(base);
  const components = componentFiles(base);
  const lines = [
    '## WEB PROJECT context',
    `Task: ${String(input || '').replace(/\s+/g, ' ').trim().slice(0, 240) || '(none)'}`,
    `Stack: ${stack.frameworks.length ? stack.frameworks.join(' · ') : 'not detected yet'}${stack.hasPackage ? ` · ${stack.name}` : ''}`,
  ];
  if (stack.scripts && Object.keys(stack.scripts).length) {
    lines.push(`Scripts: ${Object.entries(stack.scripts).slice(0, 8).map(([key, value]) => `${key}=${String(value).slice(0, 80)}`).join(' · ')}`);
  }
  if (files.length) lines.push(`Entry/design files: ${files.slice(0, 12).join(', ')}`);
  if (routes.length) lines.push(`Routes: ${routes.join(', ')}`);
  if (components.length) lines.push(`Components: ${components.join(', ')}`);
  const tokens = [];
  for (const file of files.filter((item) => /\.(?:css|scss|sass|less)$/i.test(item)).slice(0, 3)) {
    try {
      const text = fs.readFileSync(path.join(base, file), 'utf8');
      const vars = [...text.matchAll(/--[a-z0-9-]+\s*:\s*[^;]+/gi)].slice(0, 16).map((match) => match[0].trim());
      if (vars.length) tokens.push(...vars);
    } catch {}
  }
  if (tokens.length) lines.push(`Design tokens: ${[...new Set(tokens)].slice(0, 16).join('; ')}`);
  if (!files.length) lines.push('Greenfield: none yet entry file; tentukan stack and design contract before menulis.');
  lines.push('Rules: read the entry/token/component files above before changing the UI; do not guess the project structure.');
  return { changed: true, text: lines.join('\n'), files, stack, routes, components };
}

function parseColor(value) {
  const text = String(value || '').trim().toLowerCase();
  if (!text || text === 'transparent') return null;
  if (text.startsWith('#')) {
    const hex = text.slice(1);
    const full = hex.length === 3 ? hex.split('').map((char) => char + char).join('') : hex;
    if (!/^[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(full)) return null;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
      a: full.length === 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1,
    };
  }
  const match = text.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i);
  if (!match) return null;
  return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a: match[4] == null ? 1 : Number(match[4]) };
}

function luminance(color) {
  const channel = (value) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

function contrast(a, b) {
  if (!a || !b) return null;
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function browserFindings(url, viewport, data) {
  const findings = [];
  const add = (severity, category, rule, message, evidence = '') => findings.push(finding(url, 0, severity, category, rule, message, evidence));
  if (data.overflow > 2) add('high', 'responsive', 'horizontal-overflow', `Halaman overflow horizontal ${data.overflow}px di ${viewport.width}px.`);
  if (data.missingAlt > 0) add('high', 'accessibility', 'img-alt', `${data.missingAlt} images without alt text in the render.`);
  if (data.unnamed > 0) add('high', 'accessibility', 'control-name', `${data.unnamed} controls without accessible names in the render.`);
  if (data.unlabeledInputs > 0) add('medium', 'accessibility', 'input-label', `${data.unlabeledInputs} inputs without labels in the render.`);
  if (data.tinyTargets > 0) add('medium', 'accessibility', 'target-size', `${data.tinyTargets} target sentuh di bawah 24px.`);
  if (data.lowContrast > 0) add('high', 'accessibility', 'contrast', `${data.lowContrast} elemen teks di bawah kontras 4.5:1.`);
  if (data.noFocus > 0) add('medium', 'accessibility', 'focus-visible', `${data.noFocus} controls without a visible focus indicator.`);
  if (data.invisibleText > 0) add('high', 'visual', 'invisible-content', `${data.invisibleText} elemen teks tetap opacity 0 setelah render.`);
  if (data.unfilledCounters > 0) add('high', 'visual', 'counter-zero', `${data.unfilledCounters} elemen data-count masih menampilkan 0 setelah render.`);
  if (data.emptyVisuals > 0) add('high', 'visual', 'empty-visual', `${data.emptyVisuals} panel visual kosong tanpa gambar, ikon, atau teks.`);
  if (data.desktopToggle > 0) add('medium', 'responsive', 'desktop-menu-toggle', `${data.desktopToggle} tombol menu mobile tetap tampil di desktop.`);
  if (data.hiddenNavLinks > 0) add('high', 'responsive', 'hidden-desktop-nav', `${data.hiddenNavLinks} link navigasi tersembunyi di desktop.`);
  if (data.consoleErrors > 0) {
    const detail = (data.consoleErrorTexts || []).slice(0, 2).join(' | ');
    add('high', 'console', 'console-error', `${data.consoleErrors} console errors while the page loaded.${detail ? ` ${detail}` : ''}`);
  }
  if (data.networkFailures?.length) {
    add('high', 'console', 'network-error', `${data.networkFailures.length} failed request(s): ${data.networkFailures.slice(0, 3).join(', ')}`);
  }
  return findings;
}

async function browserAuditInner(url, options = {}) {
  const browser = require('./browser');
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) throw new Error('URL must http/https.');
  const widths = Array.isArray(options.viewports) && options.viewports.length
    ? options.viewports.map((value) => Number(value)).filter((value) => value >= 240 && value <= 2560).slice(0, 5)
    : [390, 768, 1440];
  const session = await browser.ensure({ width: widths[0], height: 900 });
  const page = session.page;
  session.consoleLogs.length = 0;
  session.network.length = 0;
  const navTimeout = Number(options.timeout) || 30000;
  let lastNavigationError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: navTimeout });
      lastNavigationError = null;
      break;
    } catch (err) {
      lastNavigationError = err;
      const message = String(err && err.message ? err.message : err);
      if (!/ERR_CONNECTION_REFUSED|ERR_EMPTY_RESPONSE|ERR_CONNECTION_RESET|ERR_FAILED/i.test(message) || attempt === 3) throw err;
      await page.waitForTimeout(750 * (attempt + 1));
    }
  }
  if (lastNavigationError) throw lastNavigationError;
  await page.waitForLoadState('networkidle', { timeout: Math.min(8000, navTimeout) }).catch(() => {});
  const findings = [];
  const screenshots = [];
  const outputDir = path.resolve(options.output || path.join(ROOT, 'memory', 'web-audit'));
  fs.mkdirSync(outputDir, { recursive: true });
  for (const width of widths) {
    await page.setViewportSize({ width, height: Math.max(640, Math.round(width * 0.75)) });
    await page.waitForTimeout(300);
    const data = await page.evaluate(() => {
      const visible = (el) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        const clipped = style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clipPath === 'inset(50%)';
        return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && rect.width > 1 && rect.height > 1 && !clipped;
      };
      const nameOf = (el) => String(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title') || el.innerText || el.value || '').trim();
      const controls = [...document.querySelectorAll('a,button,input,select,textarea,[role="button"]')].filter(visible);
      const namedControls = [...document.querySelectorAll('a,button,[role="button"]')].filter(visible);
      const unnamed = namedControls.filter((el) => !nameOf(el) && !el.getAttribute('aria-labelledby')).length;
      const unlabeledInputs = [...document.querySelectorAll('input,select,textarea')].filter((el) => {
        if (!visible(el) || ['hidden', 'submit', 'button', 'reset'].includes(String(el.type || '').toLowerCase())) return false;
        if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return false;
        if (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return false;
        return !el.closest('label');
      }).length;
      const tinyTargets = controls.filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && (rect.width < 24 || rect.height < 24);
      }).length;
      const missingAlt = [...document.images].filter((img) => !img.hasAttribute('alt') && visible(img)).length;
      const overflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
      const textNodes = [...document.querySelectorAll('p,span,a,button,label,h1,h2,h3,h4,h5,h6,li,td,th')].filter((el) => visible(el) && nameOf(el).length > 1).slice(0, 160);
      const parse = (value) => {
        const match = String(value).match(/rgba?\(([^)]+)\)/i);
        if (!match) return null;
        const parts = match[1].split(/[,/\s]+/).filter(Boolean).map(Number);
        return { r: parts[0] || 0, g: parts[1] || 0, b: parts[2] || 0, a: parts[3] == null ? 1 : parts[3] };
      };
      const blend = (top, bottom) => {
        const alpha = top.a == null ? 1 : top.a;
        return {
          r: top.r * alpha + bottom.r * (1 - alpha),
          g: top.g * alpha + bottom.g * (1 - alpha),
          b: top.b * alpha + bottom.b * (1 - alpha),
          a: 1,
        };
      };
      const colorOf = (el) => {
        const layers = [];
        let node = el;
        while (node && node !== document.documentElement) {
          const color = parse(getComputedStyle(node).backgroundColor);
          if (color && color.a > 0) layers.push(color);
          node = node.parentElement;
        }
        const bodyColor = parse(getComputedStyle(document.body).backgroundColor);
        layers.push(bodyColor && bodyColor.a > 0 ? bodyColor : { r: 7, g: 9, b: 12, a: 1 });
        let result = layers[layers.length - 1];
        for (let index = layers.length - 2; index >= 0; index -= 1) result = blend(layers[index], result);
        return result;
      };
      const lum = (color) => {
        const channel = (value) => {
          const v = value / 255;
          return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
      };
      const ratio = (a, b) => {
        const l1 = lum(a);
        const l2 = lum(b);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      let lowContrast = 0;
      for (const el of textNodes) {
        const raw = parse(getComputedStyle(el).color);
        const bg = colorOf(el);
        if (!raw || !bg) continue;
        const fg = raw.a < 1 ? blend(raw, bg) : raw;
        if (ratio(fg, bg) < 4.5 && !(parseFloat(getComputedStyle(el).fontSize) >= 24)) lowContrast += 1;
      }
      let noFocus = 0;
      for (const el of controls.slice(0, 40)) {
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
        try { el.focus(); } catch { continue; }
        const style = getComputedStyle(el);
        const outline = String(style.outlineStyle || '') !== 'none' && parseFloat(style.outlineWidth || '0') > 0;
        const shadow = String(style.boxShadow || '') !== 'none';
        if (!outline && !shadow) noFocus += 1;
      }
      const invisibleText = [...document.querySelectorAll('h1,h2,h3,h4,p,span,a,button,li')]
        .filter((el) => {
          if (String(el.innerText || '').trim().length < 3) return false;
          const rect = el.getBoundingClientRect();
          if (rect.width < 2 || rect.height < 2) return false;
          if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) return false;
          let node = el;
          while (node && node !== document.documentElement) {
            const style = getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return true;
            node = node.parentElement;
          }
          return false;
        })
        .slice(0, 40).length;
      const unfilledCounters = [...document.querySelectorAll('[data-count]')]
        .filter((el) => Number(el.dataset.count) > 0 && Number(String(el.textContent || '').replace(/[^\d.-]/g, '')) === 0)
        .length;
      const paintedSvg = (svg, el) => {
        if (svg.querySelector('image, use, foreignObject')) return true;
        const stack = [];
        let node = el;
        while (node && node !== document.documentElement) {
          const color = parse(getComputedStyle(node).backgroundColor);
          if (color && color.a > 0) stack.push(color);
          node = node.parentElement;
        }
        let bg = { r: 10, g: 10, b: 10, a: 1 };
        for (let i = stack.length - 1; i >= 0; i -= 1) bg = blend(stack[i], bg);
        const shapes = [...svg.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon,text')];
        return shapes.some((shape) => {
          const style = getComputedStyle(shape);
          if (Number(style.opacity || 1) <= 0.02) return false;
          return ['fill', 'stroke'].some((prop) => {
            const raw = String(style[prop] || '');
            if (raw.includes('url(')) return true;
            const color = parse(raw);
            if (!color || color.a <= 0.02) return false;
            const fg = color.a < 1 ? blend(color, bg) : color;
            return ratio(fg, bg) > 1.2;
          });
        });
      };
      const emptyVisuals = [...document.querySelectorAll('.hero-visual, .hero-preview, .pixel-frame, [data-visual], [class*="hero-visual"], [class*="pixel-frame"], .cara-visual, .apa-visual, [class$="-visual"]')]
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          if (rect.width < 120 || rect.height < 80) return false;
          if (el.querySelector('img,canvas,video,picture,iframe')) return false;
          const svg = el.querySelector('svg');
          if (svg) return !paintedSvg(svg, el);
          return String(el.innerText || '').trim().length < 12;
        }).length;
      const desktopToggle = window.innerWidth > 768
        ? [...document.querySelectorAll('.nav-toggle, .menu-toggle, [class*="hamburger"]')].filter(visible).length
        : 0;
      const navLinks = [...document.querySelectorAll('nav a, [role="navigation"] a')];
      const hiddenNavLinks = window.innerWidth > 768 && navLinks.length > 0 && navLinks.every((el) => !visible(el))
        ? navLinks.length
        : 0;
      return { overflow, missingAlt, unnamed, unlabeledInputs, tinyTargets, lowContrast, noFocus, invisibleText, unfilledCounters, emptyVisuals, desktopToggle, hiddenNavLinks, consoleErrors: 0 };
    }).catch(() => ({ overflow: 0, missingAlt: 0, unnamed: 0, unlabeledInputs: 0, tinyTargets: 0, lowContrast: 0, noFocus: 0, invisibleText: 0, unfilledCounters: 0, emptyVisuals: 0, desktopToggle: 0, hiddenNavLinks: 0, consoleErrors: 0 }));
    const errorLogs = session.consoleLogs.filter((item) => {
      if (item.type !== 'error' && item.type !== 'pageerror') return false;
      const text = `${item.text || ''} ${item.url || ''}`;
      return !/favicon\.ico/i.test(text);
    });
    data.consoleErrors = errorLogs.length;
    data.consoleErrorTexts = errorLogs.slice(0, 3).map((item) => `${item.text || item.type}${item.url ? ` (${item.url})` : ''}`);
    data.networkFailures = session.network
      .filter((item) => item.status >= 400 && !/favicon\.ico/i.test(item.url || ''))
      .slice(0, 5)
      .map((item) => `${item.status} ${item.url}`);
    const screenshot = path.join(outputDir, `web-${width}-${Date.now()}.png`);
    await page.screenshot({ path: screenshot, fullPage: true }).catch(() => {});
    if (fs.existsSync(screenshot)) screenshots.push(screenshot);
    findings.push(...browserFindings(target, { width }, data));
  }
  const unique = [];
  const seen = new Set();
  for (const item of findings) {
    const key = `${item.rule}:${item.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  const summary = summarize(unique);
  return {
    ok: summary.blocking.length === 0,
    url: target,
    viewports: widths,
    findings: unique,
    counts: summary.counts,
    score: summary.score,
    blocking: summary.blocking,
    warnings: summary.warnings,
    screenshots,
    summary: unique.length
      ? `${unique.length} temuan render (${summary.counts.high} high, ${summary.counts.medium} medium, ${summary.counts.low} low) · skor ${summary.score}/100`
      : `Render bersih di ${widths.join('/')} px.`,
  };
}

async function browserAudit(url, options = {}) {
  try {
    return await browserAuditInner(url, options);
  } finally {
    if (options.keepOpen !== true) await require('./browser').close().catch(() => {});
  }
}

function formatBrowser(report) {
  if (!report) return 'Web verify not available.';
  const lines = [
    `WEB VERIFY  ${report.ok ? 'LULUS' : 'PERLU PERBAIKAN'} · skor ${report.score}/100`,
    `URL         ${report.url}`,
    `Viewport    ${report.viewports.join(' / ')} px`,
    `Ringkas     ${report.summary}`,
  ];
  for (const item of report.findings || []) lines.push(`[${item.severity}] ${item.category}/${item.rule}: ${item.message}`);
  if (report.screenshots?.length) lines.push('', `Screenshot: ${report.screenshots.join(', ')}`);
  return lines.join('\n');
}

function latestEvidence(state, tools) {
  const observations = Array.isArray(state?.observations) ? state.observations : [];
  return observations.filter((item) => item && tools.has(String(item.tool || '')));
}

function hasDesignSkill(state) {
  const loaded = state && state.loadedSkills;
  if (!loaded) return false;
  const wanted = ['design-taste-frontend'];
  if (typeof loaded.has === 'function') return wanted.some((slug) => loaded.has(slug));
  return Array.from(loaded).some((slug) => wanted.includes(String(slug)));
}

function gate(state, ctx = {}) {
  if (ctx.planOnly || ctx.webGate === false) return { ok: true };
  if (state?.taskFrame?.question || ctx.taskFrame?.question) return { ok: true };
  if (!isWebBuildTask(state?.input || ctx.input || '')) return { ok: true };
  const touched = [...(state?.savedFiles || []), ...(state?.createdFiles || [])];
  const uiTouched = touched.some((file) => /\.(?:html?|css|scss|sass|less|jsx|tsx|vue|svelte|astro)$/i.test(String(file)));
  if (uiTouched && !hasDesignSkill(state)) {
    return {
      ok: false,
      kind: 'web',
      message: [
        'DESIGN SKILL GATE: UI files were written without loading the required design skill.',
        'Call skill_view("design-taste-frontend") first, follow its house rules, then run web_audit/web_verify again.',
        'Do not finalize a UI built from general knowledge.',
      ].join('\n'),
    };
  }
  const workspace = ctx.workspace || state?.workspace;
  if (uiTouched && workspace) {
    const fresh = audit(workspace);
    if (!fresh.ok) {
      const top = (fresh.blocking || []).slice(0, 8)
        .map((item) => `- ${item.file || '.'}:${item.line || 0} [${item.rule}] ${item.message}`)
        .join('\n');
      return {
        ok: false,
        kind: 'web',
        message: [
          `WEB GATE FAILED: ${fresh.summary || 'high-severity findings remain.'}`,
          top,
          'Fix the high-severity findings above, then run web_audit/web_verify again.',
        ].filter(Boolean).join('\n'),
      };
    }
  }
  const auditReport = state?.webAudit;
  const verify = state?.webVerify;
  const evidence = latestEvidence(state, WEB_AUDIT_TOOLS);
  const wantsRender = /\b(?:390|768|1440|viewport|responsive|render|screenshot|console\s*error|browser)\b/i.test(String(state?.input || ctx.input || ''));
  if (wantsRender && !verify && !evidence.some((item) => item.tool === 'web_verify')) {
    return {
      ok: false,
      kind: 'web',
      message: [
        'TASK WEB asks for rendered/browser verification, but web_verify has not run.',
        'Run web_verify({"url":"http://localhost:PORT"}) for 390/768/1440 px, console errors, overflow, contrast, and screenshots before final.',
        'web_audit alone only checks source; it cannot prove the rendered result.',
      ].join('\n'),
    };
  }
  if (!auditReport && !verify && !evidence.length) {
    return {
      ok: false,
      kind: 'web',
      message: [
        'TASK WEB not yet DIVERIFIKASI.',
        'before final, run minimal satu verifikasi nyata:',
        '- web_audit({"path":"."}) for audit source (security, accessibility, anti-slop, responsive).',
        '- web_verify({"URL":"http://localhost:PORT"}) if dev server running, for check render 390/768/1440 px, console, overflow, contrast, and screenshot.',
        'Perbaiki all finding high, lalu ulangi audit sampai lulus.',
      ].join('\n'),
    };
  }
  const reports = [auditReport, verify].filter(Boolean);
  const failed = reports.find((report) => report.ok === false);
  if (failed) {
    const top = (failed.blocking || []).slice(0, 8)
      .map((item) => `- ${item.file || failed.url}:${item.line || 0} [${item.rule}] ${item.message}`)
      .join('\n');
    return {
      ok: false,
      kind: 'web',
      message: [
        `WEB GATE FAILED: ${failed.summary || 'high-severity findings remain.'}`,
        top,
        'Fix the high-severity findings above, run web_audit/web_verify again, then finalize.',
      ].filter(Boolean).join('\n'),
    };
  }
  return { ok: true };
}

async function designLintGate(state, ctx = {}) {
  if (ctx.planOnly || ctx.webGate === false || ctx.designLintGate === false) return { ok: true };
  if (!isWebBuildTask(state?.input || ctx.input || '')) return { ok: true };
  if (!hasDesignSkill(state)) return { ok: true };
  const touched = [...(state?.savedFiles || []), ...(state?.createdFiles || [])];
  const uiTouched = touched.some((file) => /\.(?:html?|css|scss|sass|less|jsx|tsx|vue|svelte|astro)$/i.test(String(file)));
  if (!uiTouched) return { ok: true };
  // Sloplint is a generic checker; Hallmark's design guidance is paused.
  const skill = require('./skills').find('hallmark');
  const script = skill?.file ? path.join(path.dirname(skill.file), 'scripts', 'sloplint.mjs') : '';
  if (!script || !fs.existsSync(script)) return { ok: true };
  const root = path.resolve(ctx.workspace || process.cwd());
  let stdout;
  try {
    ({ stdout } = await execFileAsync(process.execPath, [
      script, root, '--genre', 'modern-minimal', '--scope', 'page', '--stage', 'page', '--json',
    ], { cwd: root, timeout: 60000, maxBuffer: 8 * 1024 * 1024 }));
  } catch (err) {
    stdout = String(err?.stdout || '');
    if (!stdout.trim()) return { ok: true, note: 'sloplint could not run' };
  }
  let report;
  try { report = JSON.parse(stdout); } catch { return { ok: true, note: 'sloplint returned no JSON' }; }
  const fails = Number(report?.summary?.fails) || 0;
  if (!fails) return { ok: true };
  const top = (report.findings || [])
    .filter((item) => item.grade === 'FAIL')
    .slice(0, 8)
    .map((item) => `- ${path.basename(String(item.file || ''))}:${item.line || 0} [${item.gate}] ${item.evidence}${item.fix ? ` → ${item.fix}` : ''}`)
    .join('\n');
  return {
    ok: false,
    kind: 'design',
    message: [
      `HALLMARK DESIGN GATE FAILED: ${fails} floor issue(s).`,
      top,
      'Fix every FAIL, then run the final check again.',
    ].filter(Boolean).join('\n'),
  };
}

module.exports = {
  WEB_TASK,
  WEB_BUILD,
  isWebTask,
  isWebBuildTask,
  isQuestionOnly,
  detectStack,
  walk,
  audit,
  format,
  browserAudit,
  formatBrowser,
  contextBlock,
  contextFiles,
  listRoutes,
  componentFiles,
  gate,
  designLintGate,
  parseColor,
  contrast,
};
