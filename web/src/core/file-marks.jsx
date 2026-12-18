import { extOf, nameOf } from './api.js';

function Shell({ size = 17, children }) {
  return <svg class="ex-filemark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">{children}</svg>;
}

const marks = {
  py: <Shell><path d="M11.8 2.4c-2.7 0-4.5.7-4.5 2.7v2.5h5.8v1H5.2C3.1 8.6 2.2 10 2.2 12.4s.9 3.8 3 3.8h1.9v-2.7c0-2.1 1.8-3.8 3.9-3.8h4.4c1.8 0 3.1-1.4 3.1-3.1V5.1c0-1.9-1.6-2.7-4.2-2.7h-2.5zm-2.6 1.4a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8z" fill="#3776AB"/><path d="M12.2 21.6c2.7 0 4.5-.7 4.5-2.7v-2.5h-5.8v-1h7.9c2.1 0 3-1.4 3-3.8s-.9-3.8-3-3.8h-1.9v2.7c0 2.1-1.8 3.8-3.9 3.8H8.6c-1.8 0-3.1 1.4-3.1 3.1v2.5c0 1.9 1.6 2.7 4.2 2.7h2.5zm2.6-1.4a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8z" fill="#FFD43B"/></Shell>,
  js: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="1.5" fill="#F7DF1E"/><path d="M7 17.5c.6 1 1.4 1.6 2.8 1.6 1.2 0 2.1-.6 2.1-1.8 0-1.2-.8-1.7-2.2-2.3l-.5-.2c-1.9-.8-3.1-1.8-3.1-3.9 0-2.3 1.7-3.9 4.2-3.9 1.9 0 3.2.7 4.1 2.4l-2.2 1.4c-.5-.9-1-1.2-1.9-1.2-.9 0-1.4.5-1.4 1.2 0 .8.5 1.2 1.8 1.8l.5.2c2.2 1 3.4 1.9 3.4 4.1 0 2.6-2 4.1-4.8 4.1-2.7 0-4.4-1.3-5.2-3z" fill="#111"/><path d="M17.6 18.9c.4.7 1 1.2 2 1.2 1 0 1.6-.5 1.6-1.3 0-.9-.6-1.2-1.7-1.7l-.5-.2c-1.7-.7-2.8-1.6-2.8-3.5 0-1.8 1.3-3.1 3.4-3.1 1.5 0 2.6.5 3.3 1.9l-1.8 1.2c-.4-.7-.8-.9-1.5-.9-.7 0-1.1.4-1.1.9 0 .7.4 1 1.4 1.4l.5.2c2 .9 3.1 1.8 3.1 3.7 0 2.1-1.7 3.3-4 3.3-2.2 0-3.7-1.1-4.4-2.5z" fill="#111"/></Shell>,
  jsx: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="1.5" fill="#20232A"/><circle cx="12" cy="12" r="2" fill="#61DAFB"/><g fill="none" stroke="#61DAFB" stroke-width="1.2"><ellipse cx="12" cy="12" rx="9" ry="3.6"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)"/></g></Shell>,
  ts: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="1.5" fill="#3178C6"/><path d="M6.5 11.2h7v2H11v7H9v-7H6.5zM14 18.9c.5.8 1.2 1.2 2.3 1.2 1 0 1.7-.5 1.7-1.3 0-.8-.5-1.1-1.5-1.6l-.5-.2c-1.4-.6-2.2-1.3-2.2-2.8 0-1.5 1.1-2.6 2.9-2.6 1.3 0 2.2.4 2.8 1.6l-1.5 1c-.3-.6-.7-.8-1.3-.8-.6 0-.9.3-.9.8 0 .6.3.8 1.2 1.2l.5.2c1.7.7 2.5 1.4 2.5 2.9 0 1.7-1.3 2.8-3.3 2.8-1.8 0-3-.9-3.6-2.1z" fill="#fff"/></Shell>,
  json: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="1.5" fill="#292929"/><path d="M9 5.5c-1.4 0-2 .7-2 2v2c0 1-.4 1.4-1.4 1.5v2c1 .1 1.4.5 1.4 1.5v2c0 1.3.6 2 2 2M15 5.5c1.4 0 2 .7 2 2v2c0 1 .4 1.4 1.4 1.5v2c-1 .1-1.4.5-1.4 1.5v2c0 1.3-.6 2-2 2" fill="none" stroke="#F5C542" stroke-width="1.5" stroke-linecap="round"/><circle cx="12" cy="12" r="1.2" fill="#F5C542"/></Shell>,
  md: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="1.5" fill="#111"/><path d="M4.5 17V8h2.4l2.4 3.2L11.7 8h2.4v9h-2.2v-5.4l-2.5 3.2-2.6-3.2V17zM16.5 8h2.2v5.2h2.3L18 17l-3-3.8h2.3z" fill="#fff"/></Shell>,
  css: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="1.5" fill="#264DE4"/><path d="M6 4.5h12l-1.1 13.2L12 20l-4.9-2.3z" fill="#2965F1"/><path d="M12 6.5h5l-.8 9.5-4.2 2-4.2-2 .3-3.5h2.1l-.1 1.9 1.9.9 1.9-.9.2-2.3H8.2l.2-2.3h7.4l.1-1.5H8z" fill="#fff"/></Shell>,
  html: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="1.5" fill="#E44D26"/><path d="M6 4.5h12l-1.1 13.2L12 20l-4.9-2.3z" fill="#F16529"/><path d="M12 6.5h5l-.8 9.5-4.2 2V6.5z" fill="#fff"/><path d="M8.5 9h7l-.2 2.2H10.8v2.1h4.3l-.2 2.2-2.9 1.4-2.9-1.4-.1-1.5h2.1l.1.8 1 .5 1-.5.1-1H8.2z" fill="#fff"/></Shell>,
  glb: <Shell><path d="M12 2.5l8 4.6v9.8l-8 4.6-8-4.6V7.1z" fill="#2E8B57"/><path d="M4 7.1l8 4.6 8-4.6M12 11.7v9.8" fill="none" stroke="#B9F6CA" stroke-width="1.2"/><path d="M12 2.5v9.2" stroke="#fff" stroke-width="1.2"/></Shell>,
  png: <Shell><rect x="2.5" y="3.5" width="19" height="17" rx="1.5" fill="#1B2A38"/><circle cx="8" cy="9" r="2" fill="#FFD54F"/><path d="M4 18l5-6 3 3 3-4 5 7z" fill="#69F0AE"/></Shell>,
  svg: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="1.5" fill="#111"/><path d="M6 16.5c1.6 1.1 3.4 1.3 5 .7M18 7.5c-1.6-1.1-3.4-1.3-5-.7M8 13c-.7-2 .2-4 2.4-4.8M16 11c.7 2-.2 4-2.4 4.8" fill="none" stroke="#FFB300" stroke-width="1.5" stroke-linecap="round"/></Shell>,
  sh: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="1.5" fill="#1B1B1B"/><path d="M6 7l3 3-3 3M11 14h5" fill="none" stroke="#7CFC9A" stroke-width="1.6" stroke-linecap="round"/></Shell>,
  txt: <Shell><rect x="3.5" y="2.5" width="17" height="19" rx="2" fill="#D7DCE2"/><path d="M7 8h10M7 12h10M7 16h7" stroke="#59616D" stroke-width="1.4" stroke-linecap="round"/></Shell>,
  yaml: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#CB171E"/><path d="M7 7l3 4.2V17h2v-5.8L15 7h-2.2l-1.9 2.8L9.1 7z" fill="#fff"/></Shell>,
  toml: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#9C4221"/><path d="M6.5 8h11M12 8v9" stroke="#fff" stroke-width="2" stroke-linecap="round"/></Shell>,
  lock: <Shell><rect x="4" y="10" width="16" height="11" rx="2" fill="#8B939D"/><path d="M8 10V7a4 4 0 0 1 8 0v3" fill="none" stroke="#DDE2E8" stroke-width="2"/><circle cx="12" cy="15.5" r="1.4" fill="#3C424A"/></Shell>,
  git: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#F05133"/><path d="M7 6v9a3 3 0 0 0 3 3h4M7 9h5a3 3 0 0 0 3-3" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/><circle cx="7" cy="5.5" r="1.6" fill="#fff"/><circle cx="15" cy="5.5" r="1.6" fill="#fff"/><circle cx="15" cy="18" r="1.6" fill="#fff"/></Shell>,
  docker: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#2496ED"/><g fill="#fff"><rect x="6" y="10" width="2.5" height="2.5"/><rect x="9" y="10" width="2.5" height="2.5"/><rect x="12" y="10" width="2.5" height="2.5"/><rect x="9" y="7" width="2.5" height="2.5"/><path d="M5 13.5h13c-.5 3-3 5-6.5 5S5.5 16.5 5 13.5z"/></g></Shell>,
  rust: <Shell><circle cx="12" cy="12" r="9.2" fill="#B7410E"/><path d="M9 17V8h3.4c2 0 3.1 1 3.1 2.6 0 1.2-.7 2-1.8 2.3L16 17h-2.3l-1.8-3.5H11V17zM11 10v1.8h1.2c.8 0 1.2-.3 1.2-.9s-.4-.9-1.2-.9z" fill="#fff"/></Shell>,
  go: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#00ADD8"/><path d="M5 11h5M4 14h5M14 9c3 0 5 1.5 5 4s-2 4-5 4h-2V9zm0 2v4h2c1.8 0 3-.8 3-2s-1.2-2-3-2z" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/></Shell>,
  java: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#F89820"/><path d="M9 8c2-2 4-1 4-3 0 3-3 3-3 6M7 12c-1 2 0 4 3 5M15 11c2 2 1 5-2 7" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><path d="M7 20h10" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></Shell>,
  c: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#5C6BC0"/><path d="M16 9a5 5 0 1 0 0 6" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></Shell>,
  cpp: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#00599C"/><path d="M12 9a4.5 4.5 0 1 0 0 6M15 9v6M12 12h6" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></Shell>,
  rb: <Shell><path d="M12 2.5l8 5.2-3 11.8H7L4 7.7z" fill="#CC342D"/><path d="M4 7.7h16M8 7.7L10 19M16 7.7L14 19" stroke="#F5B7B3" stroke-width="1.1"/></Shell>,
  php: <Shell><ellipse cx="12" cy="12" rx="9.5" ry="6.5" fill="#777BB4"/><path d="M7 9h2.2c1.5 0 2.3.7 2.3 2s-.8 2-2.3 2H8.6l-.4 2H6.6zM13 9h2c1.4 0 2.1.6 2.1 1.7 0 1.4-1 2.3-2.8 2.3H13l-.4 2h-1.5z" fill="#fff"/></Shell>,
  sql: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#336791"/><ellipse cx="12" cy="8" rx="6" ry="2.5" fill="#fff"/><path d="M6 8v8c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V8" fill="none" stroke="#fff" stroke-width="1.5"/><path d="M6 12c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5" fill="none" stroke="#fff" stroke-width="1.2"/></Shell>,
  env: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#E8C547"/><circle cx="9" cy="10" r="3.2" fill="none" stroke="#4A3B08" stroke-width="1.8"/><path d="M11.4 12.4L17 18M14 15l2-2M16 17l2-2" stroke="#4A3B08" stroke-width="1.8" stroke-linecap="round"/></Shell>,
  xml: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#F1662A"/><path d="M9 8l-4 4 4 4M15 8l4 4-4 4" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></Shell>,
  csv: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#217346"/><path d="M5 6h14v12H5zM5 10h14M5 14h14M9.5 6v12M14 6v12" fill="none" stroke="#fff" stroke-width="1.2"/></Shell>,
  pdf: <Shell><rect x="3.5" y="2.5" width="17" height="19" rx="2" fill="#E13B35"/><path d="M7 17V8h3c1.8 0 2.8.9 2.8 2.4S11.8 13 10 13H8.7v4zM13.5 8H16c2 0 3 1.2 3 3.5S18 15 16 15h-1v2z" fill="#fff"/></Shell>,
  zip: <Shell><rect x="4" y="2.5" width="16" height="19" rx="2" fill="#E0B341"/><path d="M12 3v10M10 5h4M10 8h4M10 11h4" stroke="#6B5310" stroke-width="1.5" stroke-linecap="round"/><path d="M9 13h6v7H9z" fill="#8A6A18"/></Shell>,
  log: <Shell><rect x="3.5" y="2.5" width="17" height="19" rx="2" fill="#252B32"/><path d="M7 7h10M7 10h8M7 13h10M7 16h6" stroke="#9AA5B1" stroke-width="1.3" stroke-linecap="round"/></Shell>,
  ipynb: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#F37626"/><path d="M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm0 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6z" fill="none" stroke="#fff" stroke-width="1.4"/><circle cx="12" cy="12" r="1.3" fill="#fff"/></Shell>,
  vue: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#41B883"/><path d="M5 6h3.5L12 12l3.5-6H19l-7 12z" fill="#fff"/><path d="M9 6h3l0 0-3 5.2L6 6z" fill="#34495E"/></Shell>,
  svelte: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#FF3E00"/><path d="M15 7c-1.5-1.5-4-1-5.5.5L6.8 10c-1 1-1 2.6 0 3.5.6.6 1.4.8 2.2.6-.3.8 0 1.7.6 2.3 1.5 1.5 4 1 5.5-.5l2.7-2.4c1-1 1-2.6 0-3.5-.6-.6-1.4-.8-2.2-.6.3-.8 0-1.7-.6-2.4z" fill="#fff"/></Shell>,
  astro: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#17191E"/><path d="M8 18l4-13 4 13M9.6 14h4.8" fill="none" stroke="#FF5D01" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></Shell>,
  font: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#4B5563"/><path d="M6 18L11 6h2l5 12M8 14h8" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></Shell>,
  video: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#B03A5B"/><path d="M10 8l6 4-6 4z" fill="#fff"/></Shell>,
  audio: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#7C3AED"/><path d="M10 16V8l6-1v8" fill="none" stroke="#fff" stroke-width="1.7"/><circle cx="8.5" cy="16" r="2" fill="#fff"/><circle cx="14.5" cy="15" r="2" fill="#fff"/></Shell>,
  binary: <Shell><rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="#374151"/><path d="M7 8h2v8H7zM13 8h4v8h-4z" fill="none" stroke="#CBD5E1" stroke-width="1.4"/></Shell>,

};

export default function FileMark({ path = '', folder = false, size = 17 }) {
  if (folder) {
    return <Shell size={size}><path d="M2.5 6h7l2 2h10v10.5h-19z" fill="#E6B450"/><path d="M2.5 8.5h19" stroke="#8A6420" stroke-width="1"/></Shell>;
  }
  const ext = extOf(path);
  const name = nameOf(path).toLowerCase();
  const aliases = { tsx: 'ts', mjs: 'js', cjs: 'js', yml: 'yaml', gitignore: 'git', gitattributes: 'git', dockerfile: 'docker', makefile: 'binary', cmake: 'binary', license: 'txt', readme: 'md', jpg: 'png', jpeg: 'png', webp: 'png', gif: 'png', ico: 'png', gltf: 'glb', scss: 'css', less: 'css', woff: 'font', woff2: 'font', ttf: 'font', otf: 'font', mp4: 'video', mov: 'video', webm: 'video', mp3: 'audio', wav: 'audio', ogg: 'audio', bat: 'sh', ps1: 'sh', pyc: 'py', rs: 'rust', h: 'c', hpp: 'cpp', cc: 'cpp' };
  const special = name === 'dockerfile' ? 'docker' : name === 'makefile' ? 'binary' : name === 'license' ? 'txt' : name === '.prettierrc' || name === '.babelrc' ? 'json' : name === '.dockerignore' ? 'docker' : name === '.gitmodules' ? 'git' : name.startsWith('readme') ? 'md' : name.startsWith('.env') ? 'env' : '';
  const key = special || aliases[ext] || ext;
  return marks[key] || <Shell size={size}><path d="M6 2.8h8l4 4v14.4H6z" fill="#2A3038"/><path d="M14 2.8v4.4h4" fill="none" stroke="#9AA5B1" stroke-width="1.2"/><path d="M9 12h6M9 15h6" stroke="#9AA5B1" stroke-width="1.2" stroke-linecap="round"/></Shell>;
}
