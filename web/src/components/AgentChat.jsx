import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import Markdown from './Markdown.jsx';

function duration(ms) {
  if (!ms) return '';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function toolTarget(message) {
  const args = message.toolArgs || {};
  return args.path || args.file || args.command || args.query || args.url || args.name || '';
}

function diffLines(message) {
  const args = message.toolArgs || {};
  if (typeof args.old_text === 'string' && typeof args.new_text === 'string') {
    const oldLines = args.old_text.split('\n').map((line) => `- ${line}`);
    const newLines = args.new_text.split('\n').map((line) => `+ ${line}`);
    return [...oldLines, ...newLines].join('\n');
  }
  const result = String(message.result || '');
  if (/^(?:@@|diff --git|--- |\+\+\+ )/m.test(result) || /\n[+-][^+-]/.test(result)) return result;
  return '';
}

function ToolCard({ message, onApply, onRender }) {
  const [open, setOpen] = useState(true);
  const diff = diffLines(message);
  const status = message.toolStatus || (message.ok === false ? 'failed' : 'done');
  const target = toolTarget(message);
  return (
    <article class={`tui-tool is-${status}`}>
      <button type="button" class="tui-tool-head" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <span class="tui-tool-name mono"><Icon name={status === 'failed' ? 'alert' : status === 'running' ? 'bolt' : 'check'} size={11} />{message.name || 'tool'}{target ? <em>· {target}</em> : null}</span>
        <span class={`tui-tool-state mono ${status}`}>{status === 'running' ? 'RUNNING' : status === 'failed' ? 'FAILED' : 'DONE'}</span>
      </button>
      {open ? (
        <div class="tui-tool-body">
          {message.content ? <pre class="tui-tool-args mono">{message.content}</pre> : null}
          {diff ? <pre class="tui-diff mono">{diff}</pre> : null}
          {message.result ? (
            <pre class="tui-tool-result mono">{message.result.slice(0, 12000)}</pre>
          ) : null}
          {message.durationMs ? <div class="tui-tool-meta mono">{duration(message.durationMs)}</div> : null}
          {message.result && /```|def |class |function |const |import /.test(message.result) ? (
            <div class="tui-tool-actions">
              <button type="button" onClick={() => onApply?.(message.result)}>Apply to Editor</button>
              {/sculta|mesh|gear|cyl\(|add\(/.test(message.result) ? <button type="button" onClick={() => onRender?.(message.result)}>Render in 3D</button> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function ThinkingCard({ message }) {
  const [open, setOpen] = useState(true);
  return (
    <div class={`tui-thinking ${open ? 'is-open' : ''}`}>
      <button type="button" class="tui-thinking-head mono" onClick={() => setOpen((value) => !value)}>
        <span class="tui-caret">▸</span>
        <span>Thinking...</span>
        {message.durationMs ? <span class="tui-muted">({duration(message.durationMs)})</span> : null}
      </button>
      {open ? (
        <div class="tui-thinking-body mono">
          {String(message.content || '').split('\n').filter(Boolean).map((line, index) => (
            <div key={index}>• {line.replace(/^[-*•]\s*/, '')}</div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function AgentChat({ messages, busy, onApply, onRender, onClear }) {
  const scroll = useRef(null);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages, busy]);
  return (
    <div class="agent-chat" aria-label="TUI agent chat">
      <div class="agent-chat-top mono">
        <span><span class={`status-dot ${busy ? 'is-live' : ''}`} />{busy ? 'LIVE / EXECUTING' : 'LIVE / LISTENING'}</span>
        <button type="button" onClick={onClear} title="Clear conversation"><Icon name="refresh" size={11} /></button>
      </div>
      <div ref={scroll} class="agent-chat-scroll">
        {!messages.length ? (
          <div class="agent-empty">
            <span class="mono">TUI SESSION READY</span>
            <p>Describe a 3D geometry change, ask for a refactor, or type <b>/</b> for every TUI command.</p>
          </div>
        ) : null}
        {messages.map((message, index) => {
          if (message.role === 'user') {
            return <div key={`${message.id || 'msg'}-${index}`} class="tui-user"><span class="tui-user-label">User</span><p>{message.content}</p></div>;
          }
          if (message.role === 'thinking') return <ThinkingCard key={`${message.id || 'msg'}-${index}`} message={message} />;
          if (message.role === 'tool') return <ToolCard key={`${message.id || 'msg'}-${index}`} message={message} onApply={onApply} onRender={onRender} />;
          if (message.role === 'plan') {
            return (
              <div key={`${message.id || 'msg'}-${index}`} class="tui-plan">
                <div class="tui-plan-head mono">PLAN</div>
                <Markdown text={message.content} onApply={onApply} onRender={onRender} />
              </div>
            );
          }
          if (message.role === 'error') {
            return <div key={`${message.id || 'msg'}-${index}`} class="tui-error"><Icon name="alert" size={12} />{message.content}</div>;
          }
          return (
            <div key={`${message.id || 'msg'}-${index}`} class={`tui-assistant ${message.streaming ? 'is-streaming' : ''}`}>
              <div class="tui-assistant-name">{message.name || 'Exelyn AI'}</div>
              <Markdown text={message.content} onApply={onApply} onRender={onRender} />
              {message.streaming ? <span class="tui-cursor" /> : null}
            </div>
          );
        })}
        {busy ? <div class="tui-busy mono"><span class="status-dot is-live" />agent is working · esc to stop</div> : null}
      </div>
    </div>
  );
}
