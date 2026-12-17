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
  if (path) for (const tab of tabs.querySelectorAll('.art-tab')) tab.classList.remove('active');
  setContext(path);
  updateBreadcrumb(path);
}

const ART_TABS = {
  welcome: { label: 'Welcome', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/></svg>' },
  model: { label: '3D Viewport', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/></svg>', close: true },
  settings: { label: 'Settings', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 3v2.4M12 18.6V21M4.2 7.5l2 1.2M17.8 15.3l2 1.2M4.2 16.5l2-1.2M17.8 8.7l2-1.2"/></svg>', close: true },
};

const CLOSE_ICON = '<button type="button" class="tab-close" aria-label="Tutup tab"><svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/></svg></button>';

function onTabKey(event, activate) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  activate();
}

function ensureArtifactTab(name) {
  let tab = tabs.querySelector(`.art-tab[data-art="${name}"]`);
  if (tab) return tab;
  const meta = ART_TABS[name];
  if (!meta) return null;
  tab = document.createElement('div');
  tab.className = 'art-tab';
  tab.dataset.art = name;
  tab.setAttribute('role', 'tab');
  tab.tabIndex = 0;
  tab.innerHTML = `<span class="tab-ico">${meta.icon}</span><span class="tab-name">${meta.label}</span>${meta.close ? CLOSE_ICON : ''}`;
  const activate = () => app()?.openArtifact(name);
  tab.addEventListener('click', (event) => {
    if (event.target.closest('.tab-close')) return;
    activate();
  });
  tab.addEventListener('keydown', (event) => onTabKey(event, activate));
  tab.querySelector('.tab-close')?.addEventListener('click', (event) => {
    event.stopPropagation();
    closeArtifactTab(name);
  });
  tabs.append(tab);
  return tab;
}

function closeArtifactTab(name) {
  const tab = tabs.querySelector(`.art-tab[data-art="${name}"]`);
  if (!tab) return;
  const wasActive = tab.classList.contains('active');
  tab.remove();
  window.dispatchEvent(new CustomEvent('exelyn:tab-closed', { detail: { tab: name } }));
  if (wasActive) app()?.openArtifact('welcome');
}

function addFileTab(file) {
  let tab = tabFor(file.path);
  if (!tab) {
    tab = document.createElement('div');
    tab.className = 'file-tab';
    tab.dataset.path = file.path;
    tab.setAttribute('role', 'tab');
    tab.tabIndex = 0;
    tab.innerHTML = `<span class="tab-ico">${fileIcon(file.path)}</span><span class="tab-name">${escapeHtml(file.path.split('/').pop())}</span><span class="tab-dot" aria-hidden="true"></span>${CLOSE_ICON}`;
    const activate = () => app()?.showFile(file.path);
    tab.addEventListener('click', (event) => {
      if (event.target.closest('.tab-close')) return;
      activate();
    });
    tab.addEventListener('keydown', (event) => onTabKey(event, activate));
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
      app()?.openArtifact('welcome');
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
  if (values.workspace !== undefined && $('sb-ws')) $('sb-ws').textContent = values.workspace;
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
  if (!open) {
    panel.style.flexBasis = '';
    panel.closest('.workbench')?.classList.remove('full');
  }
  window.dispatchEvent(new CustomEvent('exelyn:bottom', { detail: { open } }));
}

function bindBottom() {
  const panel = $('bottom');
  $('bottom-toggle')?.addEventListener('click', () => setBottom(panel.classList.contains('closed')));
  $('bottom-close')?.addEventListener('click', () => setBottom(false));
  $('sb-terminal')?.addEventListener('click', () => setBottom(panel.classList.contains('closed')));
  $('bottom-max')?.addEventListener('click', () => {
    panel.classList.remove('closed');
    const workbench = panel.closest('.workbench');
    if (workbench?.classList.contains('full')) {
      workbench.classList.remove('full');
      panel.style.flexBasis = '';
    } else {
      workbench?.classList.add('full');
      panel.style.flexBasis = `${availableHeight(panel, false)}px`;
    }
    window.dispatchEvent(new CustomEvent('exelyn:bottom', { detail: { open: true } }));
  });
  bindBottomResize(panel);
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

/* ---------- bottom panel drag resize ---------- */
const RESIZE_MIN = 80;
const RESIZE_FLOOR = 48;
const RESIZE_SNAP = 0.88;

function availableHeight(panel, keepCrumbs = true) {
  const workbench = panel.closest('.workbench');
  if (!workbench) return window.innerHeight;
  const tabbar = workbench.querySelector('.tabbar');
  const crumbs = workbench.querySelector('.crumbs');
  let reserve = tabbar ? tabbar.offsetHeight : 0;
  if (keepCrumbs && crumbs && window.getComputedStyle(crumbs).display !== 'none') reserve += crumbs.offsetHeight;
  return Math.max(RESIZE_MIN, workbench.clientHeight - reserve);
}

function bindBottomResize(panel) {
  const handle = $('bottom-resize');
  if (!handle) return;
  const workbench = panel.closest('.workbench');
  let drag = null;

  const resize = (height) => {
    const full = availableHeight(panel, false);
    const snapped = height >= full * RESIZE_SNAP;
    const limit = snapped ? full : availableHeight(panel);
    const next = snapped ? full : Math.max(RESIZE_FLOOR, Math.min(limit, height));
    workbench?.classList.toggle('full', snapped);
    panel.style.flexBasis = `${next}px`;
    return next;
  };

  handle.addEventListener('pointerdown', (event) => {
    if (panel.classList.contains('closed')) return;
    event.preventDefault();
    drag = { y: event.clientY, height: panel.getBoundingClientRect().height, last: panel.getBoundingClientRect().height };
    document.body.classList.add('resizing-rows');
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {}
  });

  handle.addEventListener('pointermove', (event) => {
    if (!drag) return;
    drag.last = resize(drag.height + (drag.y - event.clientY));
  });

  const stop = () => {
    if (!drag) return;
    const { last } = drag;
    drag = null;
    document.body.classList.remove('resizing-rows');
    if (last < RESIZE_MIN) {
      setBottom(false);
      return;
    }
    window.dispatchEvent(new CustomEvent('exelyn:bottom', { detail: { open: true } }));
  };
  handle.addEventListener('pointerup', stop);
  handle.addEventListener('pointercancel', stop);

  window.addEventListener('resize', () => {
    if (workbench?.classList.contains('full')) panel.style.flexBasis = `${availableHeight(panel, false)}px`;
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
    const file = activeFile || app()?.state?.filePath;
    if (file) app()?.showFile(file);
    else if (app()?.state?.artifact !== 'model') app()?.openArtifact('welcome');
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
  $('m-new')?.addEventListener('click', () => app()?.newSession());
  $('m-explorer')?.addEventListener('click', () => {
    shell.classList.remove('collapsed');
    setSidePanel('explorer');
    shell.classList.add('drawer-open');
    if (!$('tree').children.length) app()?.loadDir('.');
  });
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
    $('file-save')?.classList.toggle('dirty', Boolean(event.detail.dirty));
  });
  window.addEventListener('exelyn:file-saved', (event) => {
    const tab = tabFor(event.detail.path);
    if (tab) tab.classList.remove('dirty');
    $('file-save')?.classList.remove('dirty');
  });
  window.addEventListener('exelyn:files', (event) => {
    const detail = event.detail || {};
    setStatus({ files: `${detail.count || 0} item`, workspace: detail.dir });
    if ($('welcome-dir')) $('welcome-dir').textContent = detail.dir || 'workspace';
    if ($('welcome-count')) $('welcome-count').textContent = String(detail.count || 0);
    if ($('welcome-files')) $('welcome-files').textContent = String(detail.files || 0);
    if ($('welcome-folders')) $('welcome-folders').textContent = String(detail.folders || 0);
  });
  window.addEventListener('exelyn:model', (event) => setStatus({ model: event.detail.model || 'auto' }));
  window.addEventListener('exelyn:artifact', (event) => {
    const tab = event.detail.tab;
    if (tab && ART_TABS[tab]) ensureArtifactTab(tab);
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
setStatus({ lang: 'Plain Text', files: '0 item', model: 'auto' });
setBottom(false);
$('ctx-clear')?.addEventListener('click', () => {
  setContext('');
  for (const tab of tabs.querySelectorAll('.file-tab')) tab.classList.remove('active');
  app()?.openArtifact('welcome');
});

for (const card of document.querySelectorAll('[data-welcome]')) {
  card.addEventListener('click', () => {
    const action = card.dataset.welcome;
    if (action === 'file') {
      shell.classList.remove('collapsed');
      setSidePanel('explorer');
      shell.classList.add('drawer-open');
      if (!$('tree').children.length) app()?.loadDir('.');
      $('file-filter')?.focus();
      return;
    }
    if (action === 'chat') {
      app()?.newSession();
      if (window.matchMedia('(max-width: 767px)').matches) setMode('agent');
      return;
    }
    if (action === 'terminal') {
      setBottom(true);
      if (window.matchMedia('(max-width: 767px)').matches) setMode('terminal');
      return;
    }
    if (action === 'model') app()?.openArtifact('model');
  });
}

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
  ensureArtifactTab,
  updateBreadcrumb,
  isMobile: () => window.matchMedia('(max-width: 767px)').matches,
};
