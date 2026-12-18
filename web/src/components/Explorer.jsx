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

function Tree({ path, tree, expanded, onToggle, onOpen, activePath, depth = 0 }) {
  const entries = tree[path] || [];
  return (
    <div class="tree-level">
      {entries.map((entry) => {
        const isDir = entry.type === 'dir';
        const isOpen = expanded.has(entry.path);
        const active = activePath === entry.path;
        return (
          <div key={entry.path}>
            <button
              type="button"
              class={`tree-row ${active ? 'is-active' : ''}`}
              style={{ paddingLeft: `${8 + depth * 13}px` }}
              onClick={() => (isDir ? onToggle(entry.path) : onOpen(entry.path))}
              title={entry.path}
            >
              {isDir ? (
                <span class={`tree-chevron ${isOpen ? 'is-open' : ''}`}><Icon name="chevron" size={10} /></span>
              ) : <span class="tree-guide" />}
              <Icon name={isDir ? 'folder' : iconFor(entry.path)} size={12} />
              <span class="tree-name">{entry.name}</span>
              {!isDir ? <span class="tree-size mono">{formatBytes(entry.size)}</span> : null}
            </button>
            {isDir && isOpen ? (
              <Tree path={entry.path} tree={tree} expanded={expanded} onToggle={onToggle} onOpen={onOpen} activePath={activePath} depth={depth + 1} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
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

export default function Explorer({
  tree,
  expanded,
  onToggle,
  onOpen,
  activePath,
  models = [],
  activeModel,
  onSelectModel,
  parts = [],
  activePart,
  onHighlight,
  sessions = [],
  sessionId,
  onNewSession,
  onOpenSession,
  onDeleteSession,
  tab,
  setTab,
}) {
  return (
    <aside class="explorer glass" aria-label="Scene, files, and sessions">
      <div class="explorer-tabs" role="tablist" aria-label="Explorer tabs">
        <button type="button" role="tab" aria-selected={tab === 'scene'} class={tab === 'scene' ? 'is-active' : ''} onClick={() => setTab('scene')}>Scene &amp; Files</button>
        <button type="button" role="tab" aria-selected={tab === 'sessions'} class={tab === 'sessions' ? 'is-active' : ''} onClick={() => setTab('sessions')}>Sessions</button>
      </div>

      {tab === 'scene' ? (
        <div class="explorer-scroll">
          <div class="panel-label">Scene Hierarchy</div>
          <div class="scene-tree">
            <div class="scene-row is-group" style={{ paddingLeft: '6px' }}>
              <span class="scene-node group" />
              <span class="scene-name">Actuator_Assembly_v3</span>
              <Icon name="chevron" size={10} class="scene-caret" />
            </div>
            {parts.length ? parts.map((part) => (
              <button
                key={part.name}
                type="button"
                class={`scene-row is-child ${activePart === part.name ? 'is-active' : ''}`}
                style={{ paddingLeft: '22px' }}
                onClick={() => onHighlight?.(activePart === part.name ? '' : part.name)}
              >
                <span class="scene-node mesh" />
                <span class="scene-name">{part.name}</span>
                <span class="mono scene-type">{part.type || 'mesh'}</span>
              </button>
            )) : (
              <div class="panel-empty">No scene nodes yet. Generate a mesh.</div>
            )}
          </div>

          <div class="panel-label">Scripts</div>
          <div class="script-list">
            <button type="button" class={`script-row ${activePath === 'examples/generator_mesh.py' ? 'is-active' : ''}`} onClick={() => onOpen('examples/generator_mesh.py')}>
              <Icon name="file" size={12} /><span>generator_mesh.py</span>
            </button>
            <button type="button" class={`script-row ${activePath === 'web/src/app.jsx' ? 'is-active' : ''}`} onClick={() => onOpen('web/src/app.jsx')}>
              <Icon name="file" size={12} /><span>app.jsx</span>
            </button>
            <button type="button" class={`script-row ${activePath === 'main.js' ? 'is-active' : ''}`} onClick={() => onOpen('main.js')}>
              <Icon name="file" size={12} /><span>main.js</span>
            </button>
          </div>

          <div class="panel-label">Workspace</div>
          <div class="workspace-tree">
            <Tree path="." tree={tree} expanded={expanded} onToggle={onToggle} onOpen={onOpen} activePath={activePath} />
          </div>

          <div class="panel-label">Generated Models</div>
          {models.length ? (
            <div class="model-list">
              <button type="button" class={`model-row ${!activeModel ? 'is-active' : ''}`} onClick={() => onSelectModel?.(null)}>
                <Icon name="layers" size={12} /><span>Procedural assembly</span><span class="mono">live</span>
              </button>
              {models.slice(0, 6).map((model) => (
                <button key={model.name} type="button" class={`model-row ${activeModel === model.name ? 'is-active' : ''}`} onClick={() => onSelectModel?.(model)}>
                  <Icon name="cube" size={12} /><span>{basename(model.name)}</span><span class="mono">{formatBytes(model.size)}</span>
                </button>
              ))}
            </div>
          ) : <div class="panel-empty">No generated model yet.</div>}
        </div>
      ) : (
        <div class="explorer-scroll">
          <button type="button" class="new-session-btn" onClick={onNewSession}><Icon name="plus" size={12} />New Session</button>
          <div class="session-list">
            {sessions.length ? sessions.map((session) => (
              <div key={session.id} class={`session-row ${sessionId === session.id ? 'is-active' : ''}`}>
                <button type="button" class="session-main" onClick={() => onOpenSession(session.id)}>
                  <span class="session-title">{session.title || 'Sesi'}</span>
                  <span class="session-meta mono">{relativeTime(session.updatedAt)} · {session.count || 0} msg</span>
                </button>
                <button type="button" class="session-delete" onClick={() => onDeleteSession(session.id)} title="Delete session" aria-label="Delete session">
                  <Icon name="close" size={10} />
                </button>
              </div>
            )) : <div class="panel-empty">No saved session yet.</div>}
          </div>
        </div>
      )}
    </aside>
  );
}
