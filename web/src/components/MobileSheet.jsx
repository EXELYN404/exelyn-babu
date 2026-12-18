import { Icon } from '../icons.jsx';
import AgentChat from './AgentChat.jsx';
import CodeCard from './CodeCard.jsx';
import CommandBar from './CommandBar.jsx';
import { basename, formatBytes } from '../lib/api.js';

const TABS = [
  { key: 'chat', label: 'Agent Chat' },
  { key: 'code', label: 'Code' },
  { key: 'scene', label: 'Scene' },
  { key: 'files', label: 'Files' },
  { key: 'terminal', label: 'Terminal' },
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
  onStop,
  inputRef,
  models,
  activeModel,
  onSelectModel,
  messages,
  onApply,
  onRender,
  onClear,
  parts,
  activePart,
  onHighlight,
  terminalOutput,
  terminalCommand,
  setTerminalCommand,
  onRunTerminal,
  terminalBusy = false,
  commands,
  attachments,
  onRemoveAttachment,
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
        {tab === 'chat' ? <AgentChat messages={messages} busy={busy} onApply={onApply} onRender={onRender} onClear={onClear} /> : null}
        {tab === 'code' ? (
          <CodeCard file={file} content={content} onChange={onChange} onSave={onSave} status={status} branch={branch} compact />
        ) : null}
        {tab === 'scene' ? (
          <div class="sheet-scroll">
            <div class="sheet-section-label">Scene Hierarchy</div>
            {parts.length ? parts.map((part) => (
              <button key={part.name} type="button" class={`mobile-scene-row ${activePart === part.name ? 'is-active' : ''}`} onClick={() => onHighlight?.(activePart === part.name ? '' : part.name)}>
                <span class="scene-node mesh" /><span>{part.name}</span><span class="mono">{part.type || 'mesh'}</span>
              </button>
            )) : <div class="panel-empty">No scene nodes yet. Generate a mesh.</div>}
            <div class="sheet-section-label">Generated Models</div>
            <button type="button" class={`mobile-file-row ${!activeModel ? 'is-active' : ''}`} onClick={() => onSelectModel?.(null)}>
              <Icon name="layers" size={12} /><span>Procedural assembly</span><span class="mono">live</span>
            </button>
            {models.length ? models.slice(0, 6).map((model) => (
              <button key={model.name} type="button" class={`mobile-file-row ${activeModel === model.name ? 'is-active' : ''}`} onClick={() => onSelectModel?.(model)}>
                <Icon name="cube" size={12} /><span>{basename(model.name)}</span><span class="mono">{formatBytes(model.size)}</span>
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
        {tab === 'terminal' ? (
          <div class="mobile-terminal">
            <div class="terminal-output mono">
              {terminalOutput.length ? terminalOutput.map((line, index) => <div key={index} class={line.stream === 'stderr' ? 'is-error' : ''}>{line.text}</div>) : <div class="agent-empty">Belum ada output.</div>}
            </div>
            <form class="terminal-input" onSubmit={(event) => { event.preventDefault(); onRunTerminal?.(terminalCommand); }}>
              <span class="mono">$</span>
              <input value={terminalCommand} onInput={(event) => setTerminalCommand(event.currentTarget.value)} placeholder="npm test" spellcheck={false} autocomplete="off" />
              <button type="submit" class="primary-btn" disabled={terminalBusy || !terminalCommand.trim()}>{terminalBusy ? 'Running' : 'Run'}</button>
            </form>
          </div>
        ) : null}
      </div>

      <div class="sheet-prompt">
        <CommandBar
          prompt={prompt}
          setPrompt={setPrompt}
          onSubmit={onSubmit}
          onAction={onAction}
          busy={busy}
          onStop={onStop}
          inputRef={inputRef}
          commands={commands}
          tree={tree}
          attachments={attachments}
          onRemoveAttachment={onRemoveAttachment}
          compact
        />
      </div>
    </section>
  );
}
