import { Icon } from '../icons.jsx';
import CodeCard from './CodeCard.jsx';
import CommandBar from './CommandBar.jsx';
import { basename, formatBytes } from '../lib/api.js';

const TABS = [
  { key: 'code', label: 'Code' },
  { key: 'scene', label: 'Scene' },
  { key: 'files', label: 'Files' },
  { key: 'diff', label: 'AI Diff' },
];

function FileList({ tree, expanded, onToggle, onOpen, activePath, path = '.', depth = 0 }) {
  const entries = tree[path] || [];
  return (
    <div class="mobile-file-list">
      {entries.map((entry) => {
        const isDir = entry.type === 'dir';
        const isOpen = expanded.has(entry.path);
        return (
          <div key={entry.path}>
            <button
              type="button"
              class={`mobile-file-row ${activePath === entry.path ? 'is-active' : ''}`}
              style={{ paddingLeft: `${10 + depth * 14}px` }}
              onClick={() => (isDir ? onToggle(entry.path) : onOpen(entry.path))}
            >
              <Icon name={isDir ? 'folder' : 'file'} size={12} />
              <span>{entry.name}</span>
              {!isDir ? <span class="mono">{formatBytes(entry.size)}</span> : <Icon name="chevron" size={10} />}
            </button>
            {isDir && isOpen ? (
              <FileList tree={tree} expanded={expanded} onToggle={onToggle} onOpen={onOpen} activePath={activePath} path={entry.path} depth={depth + 1} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export default function MobileSheet({
  tab,
  setTab,
  file,
  content,
  onChange,
  onSave,
  status,
  branch,
  tree,
  expanded,
  onToggle,
  onOpen,
  activePath,
  onAction,
  prompt,
  setPrompt,
  onSubmit,
  busy,
  inputRef,
  models,
  activeModel,
  onSelectModel,
}) {
  return (
    <section class="mobile-sheet glass" aria-label="Workspace sheet">
      <div class="sheet-grab" aria-hidden="true"><span /></div>
      <div class="sheet-tabs" role="tablist" aria-label="Workspace tabs">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            class={`sheet-tab ${tab === item.key ? 'is-active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div class="sheet-body">
        {tab === 'code' ? (
          <CodeCard file={file} content={content} onChange={onChange} onSave={onSave} status={status} branch={branch} compact />
        ) : null}
        {tab === 'diff' ? (
          <CodeCard file={file} content={content} onChange={onChange} onSave={onSave} status={status || 'AI diff ready • Review before apply'} branch={branch} diff compact readOnly />
        ) : null}
        {tab === 'scene' ? (
          <div class="sheet-scroll">
            <div class="sheet-section-label">Scene Hierarchy</div>
            {['Actuator_Assembly_v3', 'Base_Mount_Titanium', 'Main_Arm_Segment_01', 'Joint_B12_Actuator', 'End_Effector_Gripper'].map((name, index) => (
              <div key={name} class={`mobile-scene-row ${index === 3 ? 'is-active' : ''}`}>
                <span class="scene-node mesh" />
                <span>{name}</span>
              </div>
            ))}
            <div class="sheet-section-label">Generated Models</div>
            <button type="button" class={`mobile-file-row ${!activeModel ? 'is-active' : ''}`} onClick={() => onSelectModel?.(null)}>
              <Icon name="layers" size={12} />
              <span>Procedural assembly</span>
              <span class="mono">live</span>
            </button>
            {models.length ? models.slice(0, 6).map((model) => (
              <button key={model.name} type="button" class={`mobile-file-row ${activeModel === model.name ? 'is-active' : ''}`} onClick={() => onSelectModel?.(model)}>
                <Icon name="cube" size={12} />
                <span>{basename(model.name)}</span>
                <span class="mono">{formatBytes(model.size)}</span>
              </button>
            )) : <div class="panel-empty">No generated model yet.</div>}
          </div>
        ) : null}
        {tab === 'files' ? (
          <div class="sheet-scroll">
            <div class="sheet-section-label">Workspace</div>
            <FileList tree={tree} expanded={expanded} onToggle={onToggle} onOpen={onOpen} activePath={activePath} />
          </div>
        ) : null}
      </div>

      <div class="sheet-prompt">
        <CommandBar prompt={prompt} setPrompt={setPrompt} onSubmit={onSubmit} onAction={onAction} busy={busy} inputRef={inputRef} compact />
      </div>
    </section>
  );
}
