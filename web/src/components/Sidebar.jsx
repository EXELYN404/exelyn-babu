import { Icon } from '../icons.jsx';
import { basename, ext, formatBytes } from '../lib/api.js';

function iconFor(path) {
  const type = ext(path);
  if (['glb', 'gltf', 'obj', 'stl'].includes(type)) return 'cube';
  if (['js', 'jsx', 'ts', 'tsx', 'py', 'mjs', 'cjs'].includes(type)) return 'code';
  if (['json', 'yaml', 'yml', 'toml'].includes(type)) return 'layers';
  if (['md', 'txt'].includes(type)) return 'file';
  if (['png', 'jpg', 'jpeg', 'webp', 'svg'].includes(type)) return 'sphere';
  return 'file';
}

function relativeTime(value) {
  const time = new Date(value || 0).getTime();
  if (!time) return '';
  const seconds = Math.max(1, Math.round((Date.now() - time) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
  return `${Math.round(seconds / 86400)}d`;
}

export function ProjectTree({ path, tree, expanded, onToggle, onOpen, onDelete, onRename, activePath, depth = 0 }) {
  const entries = tree[path] || [];
  return (
    <div class="tree-level">
      {entries.map((entry) => {
        const isDir = entry.type === 'dir';
        const isOpen = expanded.has(entry.path);
        return (
          <div key={entry.path} class="tree-row-wrap">
            <button
              type="button"
              class={`tree-row ${activePath === entry.path ? 'is-active' : ''}`}
              style={{ paddingLeft: `${8 + depth * 14}px` }}
              onClick={() => (isDir ? onToggle(entry.path) : onOpen(entry.path))}
              title={entry.path}
            >
              {isDir ? <span class={`tree-chevron ${isOpen ? 'is-open' : ''}`}><Icon name="chevron" size={10} /></span> : <span class="tree-guide" />}
              <Icon name={isDir ? 'folder' : iconFor(entry.path)} size={12} />
              <span class="tree-name">{entry.name}</span>
              {!isDir ? <span class="tree-size">{formatBytes(entry.size)}</span> : null}
            </button>
            {!isDir && (onRename || onDelete) ? (
              <span class="tree-actions">
                {onRename ? (
                  <button type="button" class="tree-action" onClick={() => onRename(entry.path)} title="Rename file" aria-label={`Rename ${entry.path}`}>
                    <Icon name="rename" size={10} />
                  </button>
                ) : null}
                {onDelete ? (
                  <button type="button" class="tree-action is-danger" onClick={() => onDelete(entry.path)} title="Delete file" aria-label={`Delete ${entry.path}`}>
                    <Icon name="trash" size={10} />
                  </button>
                ) : null}
              </span>
            ) : null}
            {isDir && isOpen ? (
              <ProjectTree path={entry.path} tree={tree} expanded={expanded} onToggle={onToggle} onOpen={onOpen} onDelete={onDelete} onRename={onRename} activePath={activePath} depth={depth + 1} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function SessionList({ sessions, sessionId, onOpen, onDelete, query = '', setQuery }) {
  const filtered = query
    ? sessions.filter((item) => `${item.title || ''} ${item.id}`.toLowerCase().includes(query.toLowerCase()))
    : sessions;
  const titleOf = (session) => (!session.title || session.title === 'Sesi baru' ? 'New session' : session.title);
  return (
    <div class="session-block">
      {setQuery ? (
        <label class="sidebar-search">
          <Icon name="search" size={12} />
          <input value={query} onInput={(event) => setQuery(event.currentTarget.value)} placeholder="Search sessions" />
        </label>
      ) : null}
      <div class="session-list">
        {filtered.length ? filtered.map((session) => (
          <div key={session.id} class={`session-row ${sessionId === session.id ? 'is-active' : ''}`}>
            <button type="button" class="session-main" onClick={() => onOpen(session.id)}>
              <span class="session-title">{titleOf(session)}</span>
              <span class="session-meta">{relativeTime(session.updatedAt)} · {session.count || 0} msg</span>
            </button>
            <button type="button" class="session-delete" onClick={() => onDelete(session.id)} title="Delete session" aria-label="Delete session">
              <Icon name="close" size={10} />
            </button>
          </div>
        )) : <div class="sidebar-empty">{query ? 'No session matches.' : 'No saved sessions yet.'}</div>}
      </div>
    </div>
  );
}

export function AgentSidebar({
  sessions,
  sessionId,
  sessionQuery,
  setSessionQuery,
  onNewSession,
  onOpenSession,
  onDeleteSession,
  files = [],
  attachments = [],
  onAttach,
}) {
  return (
    <aside class="sidebar" aria-label="Sessions and workspace files">
      <div class="sidebar-section">
        <div class="sidebar-head">
          <span class="sidebar-title">Sessions</span>
          <button type="button" class="sidebar-action" onClick={onNewSession} title="New session"><Icon name="plus" size={13} /></button>
        </div>
        <SessionList
          sessions={sessions}
          sessionId={sessionId}
          onOpen={onOpenSession}
          onDelete={onDeleteSession}
          query={sessionQuery}
          setQuery={setSessionQuery}
        />
      </div>
      <div class="sidebar-section sidebar-files">
        <div class="sidebar-head"><span class="sidebar-title">Workspace files</span></div>
        <div class="quick-files">
          {files.length ? files.slice(0, 14).map((path) => (
            <button key={path} type="button" class={`quick-file ${attachments.includes(path) ? 'is-active' : ''}`} onClick={() => onAttach?.(path)} title={`Attach ${path}`}>
              <Icon name={iconFor(path)} size={12} />
              <span>{basename(path)}</span>
              <span class="quick-file-add">{attachments.includes(path) ? 'added' : '+'}</span>
            </button>
          )) : <div class="sidebar-empty">No workspace files loaded.</div>}
        </div>
      </div>
    </aside>
  );
}

export function CodeSidebar({
  tab,
  setTab,
  tree,
  expanded,
  onToggle,
  onOpen,
  onDeleteFile,
  onRenameFile,
  onCreateFile,
  activePath,
  sessions,
  sessionId,
  onNewSession,
  onOpenSession,
  onDeleteSession,
}) {
  return (
    <aside class="sidebar" aria-label="Project files and sessions">
      <div class="sidebar-tabs">
        <button type="button" class={tab === 'files' ? 'is-active' : ''} onClick={() => setTab('files')}>Files</button>
        <button type="button" class={tab === 'sessions' ? 'is-active' : ''} onClick={() => setTab('sessions')}>Sessions</button>
      </div>
      {tab === 'files' ? (
        <div class="sidebar-scroll">
          <div class="sidebar-head">
            <span class="sidebar-title">Project files</span>
            <button type="button" class="sidebar-action" onClick={onCreateFile} title="New file"><Icon name="plus" size={13} /></button>
          </div>
          <ProjectTree path="." tree={tree} expanded={expanded} onToggle={onToggle} onOpen={onOpen} onDelete={onDeleteFile} onRename={onRenameFile} activePath={activePath} />
        </div>
      ) : (
        <div class="sidebar-scroll">
          <div class="sidebar-head">
            <span class="sidebar-title">Sessions</span>
            <button type="button" class="sidebar-action" onClick={onNewSession} title="New session"><Icon name="plus" size={13} /></button>
          </div>
          <SessionList sessions={sessions} sessionId={sessionId} onOpen={onOpenSession} onDelete={onDeleteSession} />
        </div>
      )}
    </aside>
  );
}

export function SceneSidebar({ parts = [], activePart, onHighlight, models = [], activeModel, onSelectModel, onRefresh }) {
  return (
    <aside class="sidebar" aria-label="Scene hierarchy and generated models">
      <div class="sidebar-scroll">
        <div class="sidebar-head"><span class="sidebar-title">Scene hierarchy</span></div>
        <div class="scene-tree">
          {parts.length ? parts.map((part) => (
            <button
              key={part.name}
              type="button"
              class={`scene-row ${activePart === part.name ? 'is-active' : ''}`}
              onClick={() => onHighlight?.(activePart === part.name ? '' : part.name)}
            >
              <span class="scene-node" />
              <span class="scene-name">{part.name}</span>
              <span class="scene-type">{part.type || 'mesh'}</span>
            </button>
          )) : <div class="sidebar-empty">Generate a mesh to populate the scene.</div>}
        </div>

        <div class="sidebar-head sidebar-head-spaced">
          <span class="sidebar-title">Generated models</span>
          <button type="button" class="sidebar-action" onClick={onRefresh} title="Refresh models"><Icon name="refresh" size={12} /></button>
        </div>
        <div class="model-list">
          <button type="button" class={`model-row ${!activeModel ? 'is-active' : ''}`} onClick={() => onSelectModel?.(null)}>
            <Icon name="layers" size={12} /><span>Procedural assembly</span><span class="model-size">live</span>
          </button>
          {models.length ? models.map((model) => (
            <button key={model.name} type="button" class={`model-row ${activeModel === model.name ? 'is-active' : ''}`} onClick={() => onSelectModel?.(model)}>
              <Icon name="cube" size={12} /><span>{basename(model.name)}</span><span class="model-size">{formatBytes(model.size)}</span>
            </button>
          )) : <div class="sidebar-empty">No generated model yet.</div>}
        </div>
      </div>
    </aside>
  );
}

export function RightPanel({ title, onCollapse, children }) {
  return (
    <aside class="right-panel" aria-label={title}>
      <header class="right-head">
        <span>{title}</span>
        <button type="button" class="header-icon" onClick={onCollapse} title="Collapse panel" aria-label="Collapse panel">
          <Icon name="panelRight" size={14} />
        </button>
      </header>
      <div class="right-body">{children}</div>
    </aside>
  );
}
