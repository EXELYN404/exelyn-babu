// Workbench shell: activity bar, editor tabs, breadcrumb, bottom panel,
// mobile workspace switcher, and the context pill above the composer.
import { fileIcon, langName } from '/fileicons.js';

const $ = (id) => document.getElementById(id);
const shell = $('shell');
const tabs = $('tabs');
const openTabs = new Map();
let activeFile = '';
let contextPath = '';

const app = () => window.exelynApp || null;

/* ---------- tabs ---------- */
function tabFor(path) {
  return tabs.querySelector(`.file-tab[data-path="${CSS.escape(path)}"]`);
}

function setActiveTab(path) {
  activeFile = path || '';
  for (const tab of tabs.querySelectorAll('.file-tab')) tab.classList.toggle('active', tab.dataset.path === path);
  for (const tab of tabs.querySelectorAll('.art-tab')) tab.classList.toggle('active', !path && tab.dataset.art === (path ? '' : tab.dataset.art) && tab.classList.contains('active'));
  if (!path) {
    for (const tab of tabs.querySelectorAll('.art-tab')) tab.classList.toggle('active', tab.dataset.art === (window.exelynApp?.state.artifact || 'model'));
  }
  setContext(path);
  updateBreadcrumb(path);
}

function addFileTab(file) {
  let tab = tabFor(file.path);
  if (!tab) {
    tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'file-tab';
    tab.dataset.path = file.path;
    tab.setAttribute('role', 'tab');
    tab.innerHTML = `<span class="tab-ico">${fileIcon(file.path)}</span><span class="tab-name">${escapeHtml(file.path.split('/').pop())}</span><span class="tab-dot" aria-hidden="true"></span><button type="button" class="tab-close" aria-label="Tutup tab"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>`;
    tab.addEventListener('click', (event) => {
      if (event.target.closest('.tab-close')) return;
      app()?.showFile(file.path);
    });
    tab.querySelector('.tab-close').addEventListener('click', (event) => {
      event.stopPropagation();
      closeTab(file.path);
    });
    tabs.append(tab);
  }
  openTabs.set(file.path, file);
  for (const item of tabs.querySelectorAll('.file-tab')) item.classList.toggle('active', item.dataset.path === file.path);
  for (const item of tabs.querySelectorAll('.art-tab')) item.classList.remove('active');
  setActiveTab(file.path);
  tabs.scrollLeft = tabs.scrollWidth;
}

function closeTab(path) {
  const tab = tabFor(path);
  if (!tab) return;
  const wasActive = tab.classList.contains('active');
  tab.remove();
  openTabs.delete(path);
  if (wasActive) {
    const next = tabs.querySelector('.file-tab:last-of-type');
    if (next) {
      app()?.showFile(next.dataset.path);
    } else {
      setActiveTab('');
      app()?.openArtifact('model');
    }
  }
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

/* ---------- breadcrumb ---------- */
function updateBreadcrumb(path) {
  const crumbs = $('crumbs');
  if (!crumbs) return;
  crumbs.textContent = '';
  if (!path) {
    const root = document.createElement('button');
    root.type = 'button';
    root.textContent = 'workspace';
    crumbs.append(root);
    return;
  }
  const parts = String(path).split('/').filter(Boolean);
  const root = document.createElement('button');
  root.type = 'button';
  root.textContent = 'workspace';
  crumbs.append(root);
  parts.forEach((part, index) => {
    const sep = document.createElement('span');
    sep.className = 'sep';
    sep.textContent = '›';
    crumbs.append(sep);
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = part;
    if (index === parts.length - 1) {
      node.insertAdjacentHTML('afterbegin', `<span class="crumb-ico">${fileIcon(part)}</span>`);
      node.style.color = 'var(--ide-text)';
    } else {
      const dir = parts.slice(0, index + 1).join('/');
      node.addEventListener('click', () => app()?.loadDir(dir));
    }
    crumbs.append(node);
  });
}

/* ---------- context pill ---------- */
function setContext(path) {
  contextPath = path || '';
  const pill = $('ctx-pill');
  if (!pill) return;
  pill.classList.toggle('hidden', !contextPath);
  if (!contextPath) return;
  $('ctx-ico').innerHTML = fileIcon(contextPath);
  $('ctx-name').textContent = contextPath;
}

/* ---------- status bar ---------- */
function setStatus(values) {
  if (values.lang !== undefined) $('sb-lang').textContent = values.lang;
  if (values.pos !== undefined) $('sb-pos').textContent = values.pos;
  if (values.files !== undefined) $('sb-files').textContent = values.files;
  if (values.workspace !== undefined) $('sb-ws').textContent = values.workspace;
  if (values.model !== undefined) $('sb-model').textContent = values.model;
}

/* ---------- activity bar + sidebar ---------- */
function setSidePanel(name) {
  $('side-explorer').classList.toggle('hidden', name !== 'explorer');
  $('side-sessions').classList.toggle('hidden', name !== 'sessions');
  $('side-title').textContent = name === 'sessions' ? 'SESSIONS' : 'EXPLORER';
  for (const button of document.querySelectorAll('.act-btn')) {
    const match = button.dataset.act === name;
    if (match) button.classList.add('active');
    else if (button.dataset.act === 'explorer' || button.dataset.act === 'sessions') button.classList.remove('active');
  }
}

function bindActivity() {
  for (const button of document.querySelectorAll('.act-btn')) {
    button.addEventListener('click', () => {
      const act = button.dataset.act;
      shell.classList.remove('collapsed');
      if (act === 'explorer' || act === 'sessions') {
        const already = !$(`side-${act}`).classList.contains('hidden');
        if (already && !shell.classList.contains('collapsed')) {
          shell.classList.add('collapsed');
        } else {
          setSidePanel(act);
          if (act === 'explorer' && !$('tree').children.length) app()?.loadDir('.');
        }
        app()?.syncLayout?.();
        return;
      }
      setSidePanel('explorer');
      if (act === 'model') app()?.openArtifact('model');
      if (act === 'settings') app()?.openArtifact('settings');
      if (act === 'settings') for (const item of document.querySelectorAll('.act-btn')) item.classList.toggle('active', item.dataset.act === 'settings');
    });
  }
  $('agent-history')?.addEventListener('click', () => {
    shell.classList.remove('collapsed');
    setSidePanel('sessions');
    shell.classList.add('drawer-open');
  });
}

/* ---------- bottom panel ---------- */
function setBottom(open) {
  const panel = $('bottom');
  panel.classList.toggle('closed', !open);
  $('bottom-toggle')?.setAttribute('aria-pressed', String(open));
  if (open) panel.classList.remove('max');
}

function bindBottom() {
  const panel = $('bottom');
  $('bottom-toggle')?.addEventListener('click', () => setBottom(panel.classList.contains('closed')));
  $('bottom-close')?.addEventListener('click', () => setBottom(false));
  $('sb-terminal')?.addEventListener('click', () => setBottom(panel.classList.contains('closed')));
  $('bottom-max')?.addEventListener('click', () => {
    panel.classList.remove('closed');
    panel.classList.toggle('max');
  });
  for (const tab of document.querySelectorAll('.bottom-tab')) {
    tab.addEventListener('click', () => {
      for (const item of document.querySelectorAll('.bottom-tab')) {
        item.classList.toggle('active', item === tab);
        item.setAttribute('aria-selected', String(item === tab));
      }
      panel.classList.toggle('logs', tab.dataset.bottom === 'logs');
    });
  }
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey && event.key === '`') {
      event.preventDefault();
      setBottom(panel.classList.contains('closed'));
    }
  });
}

/* ---------- mobile workspace switcher ---------- */
function setMode(mode) {
  if (setMode.busy) return;
  setMode.busy = true;
  try {
    applyMode(mode);
  } finally {
    setMode.busy = false;
  }
}

function applyMode(mode) {
  shell.classList.remove('mode-agent', 'mode-code', 'mode-terminal', 'mode-settings');
  shell.classList.add(`mode-${mode}`);
  for (const button of document.querySelectorAll('.m-nav-btn')) {
    const active = button.dataset.mTab === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  }
  if (mode === 'code') {
    if (activeFile) app()?.showFile(activeFile);
    else app()?.openArtifact('model');
  }
  if (mode === 'terminal') setBottom(true);
  if (mode === 'settings') app()?.openArtifact('settings');
  if (mode === 'agent') shell.classList.remove('drawer-open');
}

function bindMobile() {
  for (const button of document.querySelectorAll('.m-nav-btn')) {
    button.addEventListener('click', () => setMode(button.dataset.mTab));
  }
  $('m-new-top')?.addEventListener('click', () => app()?.newSession());
  if (window.matchMedia('(max-width: 767px)').matches) {
    setMode('agent');
    setBottom(false);
  }
}

/* ---------- events from app.js ---------- */
function bindEvents() {
  window.addEventListener('exelyn:file-open', (event) => addFileTab(event.detail));
  window.addEventListener('exelyn:file-dirty', (event) => {
    const tab = tabFor(event.detail.path);
    if (tab) tab.classList.toggle('dirty', Boolean(event.detail.dirty));
  });
  window.addEventListener('exelyn:file-saved', (event) => {
    const tab = tabFor(event.detail.path);
    if (tab) tab.classList.remove('dirty');
  });
  window.addEventListener('exelyn:files', (event) => {
    setStatus({ files: `${event.detail.count} item`, workspace: event.detail.dir });
  });
  window.addEventListener('exelyn:model', (event) => setStatus({ model: event.detail.model || 'auto' }));
  window.addEventListener('exelyn:artifact', (event) => {
    const tab = event.detail.tab;
    for (const item of tabs.querySelectorAll('.art-tab')) item.classList.toggle('active', item.dataset.art === tab);
    if (tab === 'code' && activeFile) {
      for (const item of tabs.querySelectorAll('.art-tab')) item.classList.remove('active');
      tabFor(activeFile)?.classList.add('active');
      updateBreadcrumb(activeFile);
    } else {
      updateBreadcrumb('');
    }
  });
  const editor = $('file-editor');
  const track = () => {
    const text = editor.value.slice(0, editor.selectionStart);
    const line = text.split('\n').length;
    const col = text.length - text.lastIndexOf('\n');
    setStatus({ pos: `Ln ${line}, Col ${col}` });
  };
  editor?.addEventListener('keyup', track);
  editor?.addEventListener('click', track);
  editor?.addEventListener('input', () => {
    if (activeFile) window.dispatchEvent(new CustomEvent('exelyn:file-dirty', { detail: { path: activeFile, dirty: true } }));
  });
  window.addEventListener('exelyn:lang', (event) => setStatus({ lang: langName(event.detail.path) }));
}

/* ---------- boot ---------- */
bindActivity();
bindBottom();
bindMobile();
bindEvents();
const initialView = new URLSearchParams(location.search).get('view');
if (initialView) setTimeout(() => setMode(initialView), 0);
setSidePanel('explorer');
setStatus({ lang: 'Plain Text', files: '0 item', workspace: 'workspace', model: 'auto' });
$('ctx-clear')?.addEventListener('click', () => {
  setContext('');
  for (const tab of tabs.querySelectorAll('.file-tab')) tab.classList.remove('active');
  app()?.openArtifact('model');
});

window.exelynWorkbench = {
  addFileTab,
  closeTab,
  setActiveTab,
  setContext,
  getContext: () => contextPath,
  setStatus,
  setBottom,
  setMode,
  setSidePanel,
  updateBreadcrumb,
  isMobile: () => window.matchMedia('(max-width: 767px)').matches,
};
