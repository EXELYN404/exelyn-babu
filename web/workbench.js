// EXELYN shell controller: panels, drawers, and workspace status.

const $ = (id) => document.getElementById(id);
const shell = $('shell');
const app = () => window.exelynApp || null;

let contextPath = '';
let activeFile = '';

const PANEL_IDS = {
  files: 'insp-files',
  live: 'insp-live',
  code: 'insp-code',
  model: 'insp-model',
  settings: 'insp-settings',
};

function setPanel(name) {
  const target = PANEL_IDS[name] || 'insp-files';
  if (name === 'chat') {
    if (isMobile()) closeDrawers();
    return;
  }
  shell.classList.remove('inspector-hidden');
  $('split-toggle')?.setAttribute('aria-pressed', 'true');
  for (const tab of document.querySelectorAll('.insp-tab')) {
    const active = tab.dataset.panel === name;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  for (const panel of document.querySelectorAll('.insp-panel')) panel.classList.toggle('active', panel.id === target);
  if (name === 'files' && !$('tree').children.length) app()?.loadDir('.');
  if (name === 'model') app()?.ensureViewer?.();
  if (name === 'settings') app()?.loadConfig?.();
  syncMobileNav(name);
}

function showChat() {
  if (isMobile()) closeDrawers();
  syncMobileNav('chat');
}

function toggleInspector(force) {
  const hide = typeof force === 'boolean' ? !force : !shell.classList.contains('inspector-hidden');
  shell.classList.toggle('inspector-hidden', hide);
  $('split-toggle')?.setAttribute('aria-pressed', String(!hide));
  if (isMobile()) {
    if (!hide) shell.classList.add('inspector-open');
    else shell.classList.remove('inspector-open');
  }
}

function openRail() {
  shell.classList.add('rail-open');
  $('m-menu')?.setAttribute('aria-expanded', 'true');
  if (!$('tree').children.length) app()?.loadDir('.');
}

function closeDrawers() {
  shell.classList.remove('rail-open', 'inspector-open');
  $('m-menu')?.setAttribute('aria-expanded', 'false');
}

function isMobile() {
  return window.matchMedia('(max-width: 960px)').matches;
}

function syncMobileNav(name) {
  const map = { files: 'files', live: 'live', settings: 'settings', code: 'files', model: 'files', chat: 'chat' };
  const active = map[name] || 'chat';
  for (const button of document.querySelectorAll('.m-nav-btn')) {
    const on = button.dataset.mTab === active;
    button.classList.toggle('active', on);
    button.setAttribute('aria-selected', String(on));
  }
}

function setStatus(values = {}) {
  if (values.model) {
    if ($('composer-model')) $('composer-model').textContent = values.model;
    const select = $('model-select');
    if (select) {
      const option = [...select.options].find((item) => item.value === values.model);
      if (option) select.value = values.model;
    }
  }
  if (values.lang && $('file-lang')) $('file-lang').textContent = values.lang;
}

function setContext(path) {
  contextPath = path || '';
  const pill = $('ctx-pill');
  if (!pill) return;
  pill.classList.toggle('hidden', !contextPath);
  if (!contextPath) return;
  if ($('ctx-name')) $('ctx-name').textContent = contextPath;
  if ($('ctx-ico')) {
    $('ctx-ico').innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 1.8h5.2l3.3 3.3v9.1H3.5z"/><path d="M8.7 1.8v3.5h3.3"/></svg>';
  }
}

function updateBreadcrumb(path) {
  if (path) activeFile = path;
}

function bindActivity() {
  for (const button of document.querySelectorAll('.insp-tab')) {
    button.addEventListener('click', () => setPanel(button.dataset.panel));
  }
  $('split-toggle')?.addEventListener('click', () => toggleInspector());
  $('inspector-close')?.addEventListener('click', () => {
    if (isMobile()) closeDrawers();
    else toggleInspector(false);
  });
  $('side-toggle')?.addEventListener('click', () => {
    const collapsed = shell.classList.toggle('rail-collapsed');
    $('side-toggle').setAttribute('aria-pressed', String(!collapsed));
    $('side-toggle').classList.toggle('on', !collapsed);
  });
  $('open-settings')?.addEventListener('click', () => setPanel('settings'));
  $('m-menu')?.addEventListener('click', openRail);
  $('m-side-close')?.addEventListener('click', closeDrawers);
  $('m-files')?.addEventListener('click', () => { setPanel('files'); shell.classList.add('inspector-open'); });
  $('m-scrim')?.addEventListener('click', closeDrawers);
}

function bindMobile() {
  for (const button of document.querySelectorAll('.m-nav-btn')) {
    button.addEventListener('click', () => {
      const tab = button.dataset.mTab;
      if (tab === 'chat') { showChat(); return; }
      if (tab === 'files') { setPanel('files'); shell.classList.add('inspector-open'); return; }
      if (tab === 'live') { setPanel('live'); shell.classList.add('inspector-open'); return; }
      if (tab === 'settings') { setPanel('settings'); shell.classList.add('inspector-open'); }
    });
  }
  $('m-new-top')?.addEventListener('click', () => app()?.newSession());
  syncMobileNav('chat');
}

function bindEvents() {
  window.addEventListener('exelyn:file-open', (event) => {
    activeFile = event.detail?.path || '';
    setPanel('code');
    if (isMobile()) shell.classList.add('inspector-open');
  });
  window.addEventListener('exelyn:file-dirty', (event) => {
    $('file-save')?.classList.toggle('dirty', Boolean(event.detail?.dirty));
  });
  window.addEventListener('exelyn:file-saved', () => {
    $('file-save')?.classList.remove('dirty');
  });
  window.addEventListener('exelyn:model', (event) => setStatus({ model: event.detail?.model || 'auto' }));
  window.addEventListener('exelyn:artifact', (event) => {
    const tab = event.detail?.tab;
    if (tab) setPanel(tab);
  });
  window.addEventListener('exelyn:lang', (event) => {
    const ext = String(event.detail?.path || '').split('.').pop().toUpperCase();
    if ($('file-lang')) $('file-lang').textContent = ext || 'TEXT';
  });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeDrawers();
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      app()?.newSession();
    }
  });
  window.addEventListener('resize', () => {
    if (!isMobile()) closeDrawers();
  });
}

function ensureArtifactTab() {}
function addFileTab() {}
function closeTab() {}
function setActiveTab() {}

bindActivity();
bindMobile();
bindEvents();
setPanel('files');
setStatus({ lang: 'TEXT', model: 'auto' });

$('ctx-clear')?.addEventListener('click', () => {
  setContext('');
  app()?.closeArtifact?.();
});

window.exelynWorkbench = {
  setPanel,
  showChat,
  toggleInspector,
  openRail,
  closeDrawers,
  setContext,
  getContext: () => contextPath,
  setStatus,
  setMode: (mode) => {
    if (mode === 'agent' || mode === 'chat') showChat();
    else if (mode === 'code') setPanel(activeFile ? 'code' : 'files');
    else if (mode === 'settings') setPanel('settings');
    else if (mode === 'model') setPanel('model');
    else if (mode === 'live') setPanel('live');
  },
  setSidePanel: (name) => setPanel(name),
  ensureArtifactTab,
  addFileTab,
  closeTab,
  setActiveTab,
  updateBreadcrumb,
  isMobile,
};
