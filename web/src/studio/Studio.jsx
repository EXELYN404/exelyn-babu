import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { basename, formatBytes } from '../lib/api.js';
import Markdown from './Markdown.jsx';
import FileIcon from './FileIcon.jsx';

const MODES = [
  { id: '3d', full: '3D Studio', short: '3D' },
  { id: 'code', full: 'Code Agent', short: 'Code' },
  { id: 'split', full: 'Split', short: 'Split' },
];

export function StudioHeader({ mode, onMode, model, onModel, onExport, onStatus, onSettings, onSessions, busy }) {
  return (
    <header class="st-header">
      <div class="st-capsule">
        <button type="button" class="st-brand" onClick={onStatus} title="System status">
          <span class="st-brand-dot" />
          <span>EXELYN <em>AI</em></span>
        </button>
        <span class="st-divider" />
        <nav class="st-modes" aria-label="Workspace mode">
          {MODES.map((item) => (
            <button key={item.id} type="button" class={mode === item.id ? 'is-active' : ''} onClick={() => onMode(item.id)}>
              <span class="st-mode-full">{item.full}</span><span class="st-mode-short">{item.short}</span>
            </button>
          ))}
        </nav>
        <span class="st-divider" />
        <button type="button" class="st-model" onClick={onModel} title="Provider and model">
          <i class={`st-dot ${busy ? 'is-busy' : ''}`} />
          <span class="st-model-name">{model || 'auto'}</span>
          <span class="st-model-auto">auto</span>
          <em>· free</em>
        </button>
        <button type="button" class="st-export" onClick={onExport}>Export &amp; Deploy <Icon name="export" size={14} /></button>
      </div>
      <div class="st-top-actions">
        <button type="button" class="st-round st-settings" onClick={onSettings} title="Settings"><Icon name="sliders" size={17} /></button>
        <button type="button" class="st-round" onClick={onSessions} title="Sessions and account"><Icon name="user" size={17} /></button>
      </div>
    </header>
  );
}

const TOOLS = [
  { id: 'select', icon: 'cursor', label: 'Select' },
  { id: 'wire', icon: 'cube', label: 'Toggle wireframe' },
  { id: 'move', icon: 'move', label: 'Transform' },
  { id: 'world', icon: 'sphere', label: 'World' },
  { id: 'code', icon: 'code', label: 'Code editor' },
  { id: 'files', icon: 'folder', label: 'Scene and files' },
  { id: 'settings', icon: 'sliders', label: 'Settings' },
];

export function StudioRail({ active = 'select', onAction }) {
  return (
    <aside class="st-rail" aria-label="Studio tools">
      {TOOLS.map((tool) => (
        <button key={tool.id} type="button" class={active === tool.id ? 'is-active' : ''} onClick={() => onAction?.(tool.id)} title={tool.label} aria-label={tool.label}>
          <Icon name={tool.icon} size={18} />
        </button>
      ))}
    </aside>
  );
}

function flatten(tree, path = '.', depth = 0, out = []) {
  for (const entry of tree[path] || []) {
    if (entry.type === 'dir') {
      if (depth < 2) flatten(tree, entry.path, depth + 1, out);
    } else {
      out.push(entry);
    }
  }
  return out;
}

const FALLBACK_PARTS = ['Base_Mount_Titanium', 'Main_Arm_Segment_01', 'Joint_B12_Actuator', 'End_Effector_Gripper'];

export function StudioScene({ mode = 'split', tree = {}, parts = [], activePart, onPart, models = [], activeModel, onModel, onRefresh, activePath, onOpenFile }) {
  const files = flatten(tree);
  const score = (entry) => entry.path === activePath ? 0 : /generator_mesh\.py$/i.test(entry.path) ? 1 : /\.py$/i.test(entry.name) ? 2 : /\.(jsx|tsx)$/i.test(entry.name) ? 3 : 4;
  const pool = activePath && !files.some((entry) => entry.path === activePath) ? [{ path: activePath, name: basename(activePath), size: 0, type: 'file' }, ...files] : files;
  const scripts = pool.filter((entry) => /\.(py|js|jsx|ts|tsx|json|md|css|html)$/i.test(entry.name)).sort((a, b) => score(a) - score(b) || a.path.localeCompare(b.path)).slice(0, 9);
  const assembly = parts.length ? parts : FALLBACK_PARTS;
  return (
    <aside class="st-scene" aria-label="Scene and files">
      <header class="st-panel-title">
        <span>{mode === 'code' ? 'WORKSPACE' : 'SCENE & FILES'}</span>
        <div>
          {mode !== 'code' ? <button type="button" onClick={onRefresh} title="Refresh models"><Icon name="refresh" size={13} /></button> : null}
          <button type="button" onClick={() => onOpenFile?.('examples/generator_mesh.py')} title="Open generator"><Icon name="code" size={13} /></button>
        </div>
      </header>
      {mode !== 'code' ? (
        <section class="st-scene-block">
          <button type="button" class="st-assembly"><span>▾</span><Icon name="cube" size={13} /><strong>Actuator_Assembly_v3</strong></button>
          <div class="st-parts">
            {assembly.slice(0, 7).map((part) => {
              const name = typeof part === 'string' ? part : part.name;
              return (
                <button key={name} type="button" class={`st-part ${activePart === name ? 'is-active' : ''}`} onClick={() => onPart?.(name)} title={name}>
                  <i /><span>{name}</span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
      <section class="st-scene-block">
        <div class="st-block-label"><span>{mode === 'code' ? 'FILES' : 'SCRIPTS'}</span><span>{files.length}</span></div>
        <div class="st-files">
          {scripts.map((entry) => (
            <button key={entry.path} type="button" class={`st-file ${activePath === entry.path ? 'is-active' : ''}`} onClick={() => onOpenFile?.(entry.path)} title={entry.path}>
              <FileIcon path={entry.path} size={17} />
              <span>{basename(entry.path)}</span>
              {entry.size ? <em>{formatBytes(entry.size)}</em> : null}
            </button>
          ))}
          {!scripts.length ? <div class="st-empty-small">No files found.</div> : null}
        </div>
      </section>
      {mode !== 'code' ? (
        <section class="st-scene-block">
          <div class="st-block-label"><span>GENERATED MODELS</span><span>{models.length}</span></div>
          <div class="st-models">
            {models.slice(0, 8).map((item) => (
              <button key={item.name} type="button" class={`st-model-row ${activeModel === item.name ? 'is-active' : ''}`} onClick={() => onModel?.(item)} title={item.name}>
                <FileIcon path={item.name} size={14} />
                <span>{item.name.replace(/\.glb$/i, '')}</span>
              </button>
            ))}
            {!models.length ? <div class="st-empty-small">Generate a mesh to see it here.</div> : null}
          </div>
        </section>
      ) : null}
    </aside>
  );
}

function clip(value, limit = 140) {
  const lines = String(value || '').split('\n');
  return lines.length <= limit ? lines.join('\n') : `${lines.slice(-limit).join('\n')}\n… ${lines.length - limit} earlier lines`;
}

function diffFor(message) {
  const args = message.toolArgs || {};
  if (typeof args.old_text === 'string' && typeof args.new_text === 'string') {
    return [...args.old_text.split('\n').map((line) => `- ${line}`), ...args.new_text.split('\n').map((line) => `+ ${line}`)].join('\n');
  }
  const result = String(message.result || '');
  return /^(?:@@|diff --git|--- |\+\+\+ )/m.test(result) || /\n[+-][^+-]/.test(result) ? clip(result) : '';
}

function Diff({ value }) {
  return (
    <pre class="st-diff">
      {String(value).split('\n').map((line, index) => {
        const kind = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : '';
        return <span key={index} class={kind ? `is-${kind}` : ''}>{line || ' '}{'\n'}</span>;
      })}
    </pre>
  );
}

function ToolCard({ message, onApply, onRender, onOpenFile }) {
  const [open, setOpen] = useState(true);
  const status = message.toolStatus || (message.ok === false ? 'failed' : 'done');
  const target = message.toolArgs?.path || message.toolArgs?.file || message.toolArgs?.command || '';
  const diff = diffFor(message);
  return (
    <article class={`st-tool is-${status}`}>
      <button type="button" class="st-tool-head" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <span><Icon name={status === 'failed' ? 'alert' : status === 'running' ? 'bolt' : 'check'} size={12} /><strong>{message.name || 'tool'}</strong>{target ? <em>· {target}</em> : null}</span>
        <span class={`st-tool-state ${status}`}>{status === 'running' ? 'RUNNING' : status === 'failed' ? 'FAILED' : 'DONE'}</span>
      </button>
      {open ? (
        <div class="st-tool-body">
          {message.content ? <pre>{clip(message.content)}</pre> : null}
          {diff ? <Diff value={diff} /> : null}
          {message.result ? <pre>{clip(message.result)}</pre> : null}
          <div class="st-tool-actions">
            <span>{message.durationMs ? `${(message.durationMs / 1000).toFixed(1)}s` : ''}</span>
            <div>
              {target && onOpenFile ? <button type="button" onClick={() => onOpenFile(target)}>Open file</button> : null}
              {message.result && /```|def |class |function |const |import /.test(message.result) ? <button type="button" onClick={() => onApply?.(message.result)}>Apply</button> : null}
              {/sculta|mesh|gear|cyl\(|add\(/.test(message.result || '') ? <button type="button" onClick={() => onRender?.(message.result)}>Render</button> : null}
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function Thinking({ message }) {
  const [open, setOpen] = useState(true);
  return (
    <div class="st-thinking">
      <button type="button" class="st-thinking-head" onClick={() => setOpen((value) => !value)}>
        <span>▾</span><strong>Thinking...</strong>{message.durationMs ? <em>({(message.durationMs / 1000).toFixed(1)}s)</em> : null}
      </button>
      {open ? <div class="st-thinking-body">{String(message.content || '').split('\n').filter(Boolean).slice(0, 40).map((line, index) => <div key={index}>{line.replace(/^[-*•]\s*/, '')}</div>)}</div> : null}
    </div>
  );
}

export function StudioAgent({ messages = [], busy, onApply, onRender, onClear, onOpenFile, onPrompt, tab, onTab, code, hideTabs = false }) {
  const scroll = useRef(null);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [messages, busy]);
  return (
    <aside class="st-agent" aria-label="Agent conversation">
      {!hideTabs ? <div class="st-agent-head">
        <button type="button" class={tab === 'chat' ? 'is-active' : ''} onClick={() => onTab?.('chat')}>Agent Chat</button>
        <button type="button" class={tab === 'code' ? 'is-active' : ''} onClick={() => onTab?.('code')}>Code &amp; Diff</button>
        <span>main // ai-generation</span>
      </div> : null}
      {tab === 'chat' ? (
        <div class="st-chat">
          <div ref={scroll} class="st-chat-scroll">
            {!messages.length ? (
              <div class="st-chat-empty">
                <span class="st-kicker">EXELYN AGENT</span>
                <h2>Workspace ready</h2>
                <div class="st-welcome"><span>Exelyn AI</span><p>I can inspect the assembly, edit <code>generator_mesh.py</code>, and regenerate the mesh. Describe a change or pick a starting point below.</p></div>
                <div class="st-quick">
                  {['Generate a bevel gear', 'Inspect joint clearance', 'Refactor generator_mesh.py'].map((label) => <button key={label} type="button" onClick={() => onPrompt?.(label)}>{label}</button>)}
                </div>
              </div>
            ) : null}
            {messages.slice(-40).map((message, index) => {
              const key = `${message.id || 'm'}-${index}`;
              if (message.role === 'user') return <div key={key} class="st-user"><span>User</span><p>{message.content}</p></div>;
              if (message.role === 'thinking') return <Thinking key={key} message={message} />;
              if (message.role === 'tool') return <ToolCard key={key} message={message} onApply={onApply} onRender={onRender} onOpenFile={onOpenFile} />;
              if (message.role === 'error') return <div key={key} class="st-error"><Icon name="alert" size={13} />{message.content}</div>;
              return <div key={key} class={`st-agent-msg ${message.streaming ? 'is-streaming' : ''}`}><span>{message.name || 'Agent'}</span><Markdown text={message.content} onApply={onApply} onRender={onRender} /></div>;
            })}
            {busy ? <div class="st-busy"><i class="st-dot is-busy" />Agent is working. Press Esc to stop.</div> : null}
          </div>
          <footer class="st-agent-foot"><span><i class={`st-dot ${busy ? 'is-busy' : ''}`} />{busy ? 'Live / Executing' : 'Live / Listening'}</span><span>Ready</span>{messages.length ? <button type="button" onClick={onClear} title="Clear conversation"><Icon name="refresh" size={12} /></button> : null}</footer>
        </div>
      ) : <div class="st-agent-code">{code}</div>}
    </aside>
  );
}

export function StudioComposer({ prompt, setPrompt, onSubmit, busy, onStop, inputRef, activePath, attachments = [], onRemove, onAttach }) {
  return (
    <form class="st-composer" onSubmit={(event) => { event.preventDefault(); onSubmit?.(); }}>
      <button type="button" class="st-attach" onClick={onAttach} title="Attach file"><Icon name="plus" size={17} /></button>
      <div class="st-compose-main">
        <div class="st-chips">
          {activePath ? <span class="st-chip"><i />@{basename(activePath)}</span> : null}
          {attachments.map((path) => <span key={path} class="st-chip">@{basename(path)}<button type="button" onClick={() => onRemove?.(path)}><Icon name="close" size={10} /></button></span>)}
        </div>
        <input ref={inputRef} value={prompt} onInput={(event) => setPrompt(event.currentTarget.value)} placeholder="Describe 3D geometry, shader, or code changes..." aria-label="Message Exelyn AI" />
      </div>
      {busy ? <button type="button" class="st-send is-stop" onClick={onStop} title="Stop"><Icon name="stop" size={16} /></button> : <button type="submit" class="st-send" title="Send"><Icon name="send" size={17} /></button>}
    </form>
  );
}

export function StudioActions({ mode, onMesh, onRefactor, onExport, meshReady }) {
  return (
    <div class="st-actions">
      <button type="button" onClick={onMesh} disabled={!meshReady}><Icon name="cube" size={14} />Generate Mesh</button>
      <button type="button" onClick={onRefactor}><Icon name="diff" size={14} />{mode === '3d' ? 'Adjust Dimensions' : 'Refactor Code'}</button>
      <button type="button" onClick={onExport}><Icon name="export" size={14} />Export GLTF</button>
    </div>
  );
}

export function StudioStage({ children, activePart, stats, wireframe }) {
  const part = activePart || 'Joint_B12_Actuator';
  const polys = stats?.polys || '1.42M';
  return (
    <section class="st-stage">
      <div class="st-stage-canvas">{children}</div>
      <div class="st-stage-chips"><span><i class="st-dot" />HologramWire</span><span>{wireframe ? 'Wireframe' : 'Solid'}</span></div>
      <div class="st-callout is-a"><span class="st-line" /><span class="st-label"><strong>{part}</strong><em>Pitch Pivot · 42.5°</em></span></div>
      <div class="st-callout is-b"><span class="st-line" /><span class="st-label"><strong>Clearance</strong><em>0.15 mm</em></span></div>
      <div class="st-callout is-c"><span class="st-line" /><span class="st-label"><strong>{polys} polys</strong><em>Manifold</em></span></div>
      <div class="st-stage-foot"><span>Perspective</span><span>{wireframe ? 'HologramWire' : 'Solid'}</span><span>Focus: {part}</span></div>
    </section>
  );
}

export function StudioTerminal({ messages = [] }) {
  const lines = messages.filter((message) => message.role === 'tool' || message.role === 'error').slice(-12);
  return (
    <div class="st-terminal">
      <div class="st-terminal-head"><span><i class="st-dot" />shell</span><span>workspace</span></div>
      <div class="st-terminal-body">
        {lines.length ? lines.map((message, index) => <div key={index} class={message.role === 'error' ? 'is-error' : ''}><span>{message.role === 'error' ? '!' : '$'}</span><code>{String(message.content || message.result || message.name || '').split('\n').slice(0, 4).join('\n')}</code></div>) : <div class="st-terminal-empty"><Icon name="code" size={16} />Tool output will appear here.</div>}
      </div>
    </div>
  );
}
