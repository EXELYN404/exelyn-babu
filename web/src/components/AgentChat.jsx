import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import Markdown from './Markdown.jsx';

const MAX_VISIBLE = 30;
const MAX_TOOL_LINES = 200;

function duration(ms) {
  if (!ms) return '';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function clipLines(value, limit = MAX_TOOL_LINES) {
  const lines = String(value || '').split('\n');
  if (lines.length <= limit) return lines.join('\n');
  return `${lines.slice(-limit).join('\n')}\n… ${lines.length - limit} earlier lines hidden`;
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
    return clipLines([...oldLines, ...newLines].join('\n'));
  }
  const result = String(message.result || '');
  if (/^(?:@@|diff --git|--- |\+\+\+ )/m.test(result) || /\n[+-][^+-]/.test(result)) return clipLines(result);
  return '';
}

function ToolCard({ message, onApply, onRender, onOpenFile }) {
  const [open, setOpen] = useState(false);
  const diff = diffLines(message);
  const status = message.toolStatus || (message.ok === false ? 'failed' : 'done');
  const target = toolTarget(message);
  const fileTarget = message.toolArgs?.path || message.toolArgs?.file || '';
  return (
    <article class={`tool-card is-${status}`}>
      <button type="button" class="tool-head" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <span class="tool-name"><Icon name={status === 'failed' ? 'alert' : status === 'running' ? 'bolt' : 'check'} size={12} />{message.name || 'tool'}{target ? <em>{target}</em> : null}</span>
        <span class={`tool-state ${status}`}>{status === 'running' ? 'Running' : status === 'failed' ? 'Failed' : 'Done'}</span>
      </button>
      {open ? (
        <div class="tool-body">
          {message.content ? <pre class="tool-code">{clipLines(message.content)}</pre> : null}
          {diff ? <pre class="tool-diff">{diff}</pre> : null}
          {message.result ? <pre class="tool-code">{clipLines(message.result)}</pre> : null}
          <div class="tool-foot">
            {message.durationMs ? <span>{duration(message.durationMs)}</span> : <span />}
            <div class="tool-actions">
              {fileTarget && onOpenFile ? <button type="button" onClick={() => onOpenFile(fileTarget)}>Open file</button> : null}
              {message.result && /```|def |class |function |const |import /.test(message.result) ? <button type="button" onClick={() => onApply?.(message.result)}>Apply to editor</button> : null}
              {/sculta|mesh|gear|cyl\(|add\(/.test(message.result || '') ? <button type="button" onClick={() => onRender?.(message.result)}>Render in 3D</button> : null}
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function ThinkingCard({ message }) {
  const [open, setOpen] = useState(false);
  return (
    <div class={`thinking-card ${open ? 'is-open' : ''}`}>
      <button type="button" class="thinking-head" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <span class="thinking-caret">▸</span>
        <span>Thinking...</span>
        {message.durationMs ? <span class="thinking-time">{duration(message.durationMs)}</span> : null}
      </button>
      {open ? (
        <div class="thinking-body">
          {String(message.content || '').split('\n').filter(Boolean).slice(0, 40).map((line, index) => (
            <div key={index}>{line.replace(/^[-*•]\s*/, '')}</div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function AgentChat({
  messages = [],
  busy,
  onApply,
  onRender,
  onClear,
  onOpenFile,
  quickStarts = [],
  onQuickStart,
  emptyTitle = 'What should Exelyn work on?',
  emptyText = 'Read files, run tests, search the web, edit code, or generate a 3D mesh.',
  compact = false,
}) {
  const [visibleCount, setVisibleCount] = useState(MAX_VISIBLE);
  const scroll = useRef(null);

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages, busy]);

  const visible = messages.slice(-visibleCount);
  const hidden = Math.max(0, messages.length - visible.length);

  return (
    <div class={`agent-chat ${compact ? 'is-compact' : ''}`} aria-label="Agent conversation">
      <div class="chat-status">
        <span><span class={`status-dot ${busy ? 'is-live' : ''}`} />{busy ? 'Executing' : 'Listening'}</span>
        {messages.length ? <button type="button" onClick={onClear} title="Clear conversation"><Icon name="refresh" size={12} /></button> : null}
      </div>
      <div ref={scroll} class="chat-scroll">
        {!messages.length ? (
          <div class="agent-empty">
            <span class="empty-kicker">Workspace ready</span>
            <h2>{emptyTitle}</h2>
            <p>{emptyText}</p>
            {quickStarts.length ? (
              <div class="quick-starts">
                {quickStarts.map((item) => (
                  <button key={item.label} type="button" class="quick-start" onClick={() => onQuickStart?.(item)}>
                    <Icon name={item.icon || 'arrow'} size={13} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {hidden > 0 ? (
          <button type="button" class="load-earlier" onClick={() => setVisibleCount((value) => value + MAX_VISIBLE)}>
            Load earlier messages ({hidden})
          </button>
        ) : null}
        {visible.map((message, index) => {
          const key = `${message.id || 'msg'}-${index}`;
          if (message.role === 'user') {
            return <div key={key} class="message-user"><span class="message-label">You</span><p>{message.content}</p></div>;
          }
          if (message.role === 'thinking') return <ThinkingCard key={key} message={message} />;
          if (message.role === 'tool') return <ToolCard key={key} message={message} onApply={onApply} onRender={onRender} onOpenFile={onOpenFile} />;
          if (message.role === 'plan') {
            return (
              <div key={key} class="message-plan">
                <div class="message-plan-head">Plan</div>
                <Markdown text={message.content} onApply={onApply} onRender={onRender} />
              </div>
            );
          }
          if (message.role === 'error') {
            return <div key={key} class="message-error"><Icon name="alert" size={13} />{message.content}</div>;
          }
          return (
            <div key={key} class={`message-assistant ${message.streaming ? 'is-streaming' : ''}`}>
              <div class="message-label">{message.name || 'Exelyn AI'}</div>
              <Markdown text={message.content} onApply={onApply} onRender={onRender} />
              {message.streaming ? <span class="stream-cursor" /> : null}
            </div>
          );
        })}
        {busy ? <div class="chat-busy"><span class="status-dot is-live" />Agent is working. Press Esc to stop.</div> : null}
      </div>
    </div>
  );
}
