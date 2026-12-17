// VS Code style file and folder icons. Brand marks are filled, UI glyphs use
// a consistent 1.75 stroke so the explorer and tab bar read like a real IDE.
const wrap = (body, extra = '') => `<svg viewBox="0 0 16 16" aria-hidden="true" ${extra}>${body}</svg>`;

const JS = wrap('<rect x="1.5" y="1.5" width="13" height="13" rx="1.6" fill="#F7DF1E"/><text x="8" y="11.4" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="7" font-weight="700" fill="#1a1a1a">JS</text>');
const TS = wrap('<rect x="1.5" y="1.5" width="13" height="13" rx="1.6" fill="#3178C6"/><text x="8" y="11.4" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="7" font-weight="700" fill="#ffffff">TS</text>');
const REACT = (color) => wrap(`<g fill="none" stroke="${color}" stroke-width="1.1"><ellipse cx="8" cy="8" rx="6.4" ry="2.5"/><ellipse cx="8" cy="8" rx="6.4" ry="2.5" transform="rotate(60 8 8)"/><ellipse cx="8" cy="8" rx="6.4" ry="2.5" transform="rotate(120 8 8)"/></g><circle cx="8" cy="8" r="1.35" fill="${color}"/>`);
const PYTHON = wrap('<path fill="#3776AB" d="M8 1.2c-2 0-3.4.6-3.4 2.2v2.1h3.5v.7H3.3c-1.6 0-2.2 1.1-2.2 3s.5 3 2.1 3h1.3V9.9c0-1.5 1-2.4 2.5-2.4h2.6c1.2 0 2-.8 2-2V3.4c0-1.4-1.4-2.2-3.6-2.2z"/><path fill="#FFD43B" d="M8 14.8c2 0 3.4-.6 3.4-2.2v-2.1H7.9v-.7h4.8c1.6 0 2.2-1.1 2.2-3s-.5-3-2.1-3h-1.3v2.3c0 1.5-1 2.4-2.5 2.4H6.4c-1.2 0-2 .8-2 2v2.1c0 1.4 1.4 2.2 3.6 2.2z"/><circle cx="5.6" cy="3.1" r=".55" fill="#fff"/><circle cx="10.4" cy="12.9" r=".55" fill="#1a1a1a"/>');
const RUST = wrap('<circle cx="8" cy="8" r="2.1" fill="none" stroke="#DEA584" stroke-width="1.5"/><g stroke="#F74C00" stroke-width="1.5" stroke-linecap="round"><path d="M8 1.3v1.9M8 12.8v1.9M1.3 8h1.9M12.8 8h1.9M3.3 3.3l1.4 1.4M11.3 11.3l1.4 1.4M3.3 12.7l1.4-1.4M11.3 4.7l1.4-1.4"/></g>');
const JSON_ICON = wrap('<path d="M5.6 1.8c-1.5 0-1.9.8-1.9 1.9v1.6c0 .8-.5 1.2-1.4 1.2v1c.9 0 1.4.4 1.4 1.2v1.6c0 1.1.4 1.9 1.9 1.9M10.4 1.8c1.5 0 1.9.8 1.9 1.9v1.6c0 .8.5 1.2 1.4 1.2v1c-.9 0-1.4.4-1.4 1.2v1.6c0 1.1-.4 1.9-1.9 1.9" fill="none" stroke="#FBC02D" stroke-width="1.35" stroke-linecap="round"/>');
const HTML5 = wrap('<path fill="#E44D26" d="M2.2 1.4h11.6l-1.1 12.1L8 14.6l-4.7-1.1z"/><path fill="#F16529" d="M8 2.6v11l3.8-.9.9-10.1z"/><path fill="#fff" d="M5.1 4.6h5.8l-.2 1.9H7.2l.1 1.3h3.2l-.3 3.2-2.2.6-2.2-.6-.1-1.6h1.6l.1.7.6.2.6-.2.1-.9H5.6z"/>');
const CSS3 = wrap('<path fill="#264DE4" d="M2.2 1.4h11.6l-1.1 12.1L8 14.6l-4.7-1.1z"/><path fill="#2965F1" d="M8 2.6v11l3.8-.9.9-10.1z"/><path fill="#fff" d="M5.2 4.4h5.6l-.2 1.7H5.4zm-.3 3.1h4.8l-.2 1.7H5.1zm-.2 3.1h3.1l.1 1.1.9.2v1.6l-2.1-.6z"/>');
const MD = wrap('<rect x="1.4" y="3.1" width="13.2" height="9.8" rx="1.2" fill="none" stroke="#519ABA" stroke-width="1.3"/><path d="M3.6 10.6V5.7h1.2l1.3 1.9 1.3-1.9h1.2v4.9H7.4V8.1L6.1 10 4.8 8.1v2.5zm6.9 0V5.7h1.2v3.2l1.3-1.4.9.9-2.2 2.2z" fill="#519ABA"/>');
const YAML = wrap('<path d="M3.1 1.8h6.2l3.6 3.6v8.8H3.1z" fill="none" stroke="#CB171E" stroke-width="1.25" stroke-linejoin="round"/><path d="M9.1 1.8v3.8h3.8" fill="none" stroke="#CB171E" stroke-width="1.25" stroke-linejoin="round"/><path d="M5 8.6h6M5 10.6h6M5 12.4h3.6" stroke="#CB171E" stroke-width="1.05" stroke-linecap="round"/>');
const SQL = wrap('<ellipse cx="8" cy="3.6" rx="5" ry="2" fill="none" stroke="#F29111" stroke-width="1.3"/><path d="M3 3.6v8.8c0 1.1 2.2 2 5 2s5-.9 5-2V3.6M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" fill="none" stroke="#F29111" stroke-width="1.3"/>');
const SH = wrap('<rect x="1.4" y="2.4" width="13.2" height="11.2" rx="1.4" fill="#1f2430" stroke="#4EAA25" stroke-width="1.2"/><path d="m4.4 6.2 2 1.8-2 1.8M8 10.4h3.6" fill="none" stroke="#4EAA25" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>');
const TOML = wrap('<path d="M3.1 1.8h6.2l3.6 3.6v8.8H3.1z" fill="none" stroke="#9C4221" stroke-width="1.25" stroke-linejoin="round"/><path d="M9.1 1.8v3.8h3.8" fill="none" stroke="#9C4221" stroke-width="1.25" stroke-linejoin="round"/><path d="M5.2 8.4h2M5.2 10.4h3.4M5.2 12.4h2.6" stroke="#9C4221" stroke-width="1.05" stroke-linecap="round"/>');
const IMAGE = wrap('<rect x="1.8" y="2.4" width="12.4" height="11.2" rx="1.4" fill="none" stroke="#A074C4" stroke-width="1.25"/><circle cx="5.6" cy="6.1" r="1.15" fill="#A074C4"/><path d="m3.2 12.4 3.6-3.8 2.4 2.4 1.8-1.9 2.1 2.1" fill="none" stroke="#A074C4" stroke-width="1.25" stroke-linejoin="round"/>');
const GIT = wrap('<circle cx="4.6" cy="3.6" r="1.5" fill="none" stroke="#F05032" stroke-width="1.35"/><circle cx="11.4" cy="8" r="1.5" fill="none" stroke="#F05032" stroke-width="1.35"/><circle cx="4.6" cy="12.4" r="1.5" fill="none" stroke="#F05032" stroke-width="1.35"/><path d="M4.6 5.1v5.8M6.1 8h3.8" fill="none" stroke="#F05032" stroke-width="1.35"/>');
const LOCK = wrap('<rect x="3.1" y="6.6" width="9.8" height="7.2" rx="1.3" fill="none" stroke="#FBBF24" stroke-width="1.35"/><path d="M5.4 6.6V4.9a2.6 2.6 0 0 1 5.2 0v1.7" fill="none" stroke="#FBBF24" stroke-width="1.35"/>');
const FILE = wrap('<path d="M3.4 1.8h5.6l3.6 3.6v8.8H3.4z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M9 1.8v3.8h3.6" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>');
const FOLDER = wrap('<path d="M1.8 3.4h4.1l1.3 1.5h7v7.7H1.8z" fill="currentColor" opacity=".22"/><path d="M1.8 3.4h4.1l1.3 1.5h7v7.7H1.8z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>');

const BY_EXT = {
  js: JS, mjs: JS, cjs: JS, jsx: REACT('#61DAFB'),
  ts: TS, mts: TS, cts: TS, tsx: REACT('#3178C6'),
  py: PYTHON, pyw: PYTHON, rs: RUST, json: JSON_ICON, jsonc: JSON_ICON,
  html: HTML5, htm: HTML5, css: CSS3, scss: CSS3, sass: CSS3, less: CSS3,
  md: MD, markdown: MD, yaml: YAML, yml: YAML, sql: SQL,
  sh: SH, bash: SH, zsh: SH, toml: TOML,
  png: IMAGE, jpg: IMAGE, jpeg: IMAGE, gif: IMAGE, svg: IMAGE, webp: IMAGE, ico: IMAGE,
};
const BY_NAME = {
  'cargo.toml': RUST, 'cargo.lock': LOCK, 'package.json': JSON_ICON, 'package-lock.json': LOCK,
  '.gitignore': GIT, '.gitattributes': GIT, 'dockerfile': SH, 'makefile': SH, 'license': FILE,
};
const FOLDER_COLOR = {
  '.git': '#F05032', '.exelyn': '#38BDF8', '.github': '#A1A1AA', '.agents': '#38BDF8',
  'src': '#3B82F6', 'components': '#A78BFA', 'public': '#FBBF24', 'dist': '#F87171',
  'node_modules': '#4ADE80', 'test': '#F472B6', 'tests': '#F472B6', 'docs': '#60A5FA',
  'skills': '#38BDF8', 'agent': '#38BDF8', 'web': '#22D3EE', 'assets': '#A78BFA',
};

export function fileIcon(name, type) {
  if (type === 'dir') {
    const color = FOLDER_COLOR[String(name || '').toLowerCase()] || '#8b949e';
    return FOLDER.replace(/currentColor/g, color);
  }
  const lower = String(name || '').toLowerCase();
  if (BY_NAME[lower]) return BY_NAME[lower];
  const ext = lower.includes('.') ? lower.split('.').pop() : '';
  return BY_EXT[ext] || FILE;
}

export function folderIcon(name, open = false) {
  const color = FOLDER_COLOR[String(name || '').toLowerCase()] || '#8b949e';
  const body = open
    ? '<path d="M1.8 3.4h4.1l1.3 1.5h7l-1.3 7.7H1.8z" fill="currentColor" opacity=".24"/><path d="M1.8 3.4h4.1l1.3 1.5h7l-1.3 7.7H1.8z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>'
    : '<path d="M1.8 3.4h4.1l1.3 1.5h7v7.7H1.8z" fill="currentColor" opacity=".22"/><path d="M1.8 3.4h4.1l1.3 1.5h7v7.7H1.8z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>';
  return wrap(body).replace(/currentColor/g, color);
}

const LABELS = {
  js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript React',
  ts: 'TypeScript', mts: 'TypeScript', tsx: 'TypeScript React', py: 'Python', rs: 'Rust',
  json: 'JSON', jsonc: 'JSON with Comments', html: 'HTML', css: 'CSS', scss: 'SCSS',
  md: 'Markdown', yaml: 'YAML', yml: 'YAML', sql: 'SQL', sh: 'Shell Script',
  toml: 'TOML', png: 'Image', jpg: 'Image', svg: 'SVG',
};

export function langName(name) {
  const lower = String(name || '').toLowerCase();
  if (lower === 'cargo.toml') return 'TOML';
  if (lower === 'package.json') return 'JSON';
  if (lower === 'dockerfile') return 'Dockerfile';
  const ext = lower.includes('.') ? lower.split('.').pop() : '';
  return LABELS[ext] || 'Plain Text';
}
