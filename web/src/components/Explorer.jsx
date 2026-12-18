import { Icon } from '../icons.jsx';
import { basename, ext, formatBytes } from '../lib/api.js';

const SCENE = [
  { label: 'Actuator_Assembly_v3', type: 'group', depth: 0, open: true },
  { label: 'Base_Mount_Titanium', type: 'mesh', depth: 1 },
  { label: 'Main_Arm_Segment_01', type: 'mesh', depth: 1 },
  { label: 'Joint_B12_Actuator', type: 'mesh', depth: 1, active: true },
  { label: 'End_Effector_Gripper', type: 'mesh', depth: 1 },
];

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
              ) : (
                <span class="tree-guide" />
              )}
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

export default function Explorer({ tree, expanded, onToggle, onOpen, activePath, models = [], activeModel, onSelectModel }) {
  return (
    <aside class="explorer glass" aria-label="Scene and files">
      <div class="panel-kicker">SCENE &amp; FILES</div>

      <div class="panel-section">
        <div class="panel-label">Scene Hierarchy</div>
        <div class="scene-tree">
          {SCENE.map((node) => (
            <div key={node.label} class={`scene-row ${node.active ? 'is-active' : ''}`} style={{ paddingLeft: `${6 + node.depth * 14}px` }}>
              <span class={`scene-node ${node.type}`} />
              <span class="scene-name">{node.label}</span>
              {node.type === 'group' ? <Icon name="chevron" size={10} class="scene-caret" /> : null}
            </div>
          ))}
        </div>
      </div>

      <div class="panel-section">
        <div class="panel-label">Scripts</div>
        <div class="script-list">
          <button type="button" class={`script-row ${activePath === 'examples/generator_mesh.py' ? 'is-active' : ''}`} onClick={() => onOpen('examples/generator_mesh.py')}>
            <Icon name="file" size={12} />
            <span>generator_mesh.py</span>
          </button>
          <button type="button" class={`script-row ${activePath === 'web/src/app.jsx' ? 'is-active' : ''}`} onClick={() => onOpen('web/src/app.jsx')}>
            <Icon name="file" size={12} />
            <span>app.jsx</span>
          </button>
          <button type="button" class={`script-row ${activePath === 'main.js' ? 'is-active' : ''}`} onClick={() => onOpen('main.js')}>
            <Icon name="file" size={12} />
            <span>main.js</span>
          </button>
        </div>
      </div>

      <div class="panel-section">
        <div class="panel-label">Workspace</div>
        <div class="workspace-tree">
          <Tree path="." tree={tree} expanded={expanded} onToggle={onToggle} onOpen={onOpen} activePath={activePath} />
        </div>
      </div>

      <div class="panel-section">
        <div class="panel-label">Generated Models</div>
        {models.length ? (
          <div class="model-list">
            <button type="button" class={`model-row ${!activeModel ? 'is-active' : ''}`} onClick={() => onSelectModel?.(null)}>
              <Icon name="layers" size={12} />
              <span>Procedural assembly</span>
              <span class="mono">live</span>
            </button>
            {models.slice(0, 4).map((model) => (
              <button key={model.name} type="button" class={`model-row ${activeModel === model.name ? 'is-active' : ''}`} onClick={() => onSelectModel?.(model)}>
                <Icon name="cube" size={12} />
                <span>{basename(model.name)}</span>
                <span class="mono">{formatBytes(model.size)}</span>
              </button>
            ))}
          </div>
        ) : (
          <div class="panel-empty">No generated model yet.</div>
        )}
      </div>
    </aside>
  );
}
