import AgentChat from './AgentChat.jsx';
import CodeCard from './CodeCard.jsx';

export default function WorkspaceCard({
  tab,
  setTab,
  branch,
  messages,
  busy,
  onApply,
  onRender,
  onClear,
  file,
  content,
  onChange,
  onSave,
  status,
  diff,
  onToggleDiff,
}) {
  return (
    <section class="workspace-card glass" aria-label="Agent and code workspace">
      <header class="workspace-card-head">
        <div class="workspace-tabs" role="tablist" aria-label="Agent workspace tabs">
          <button type="button" role="tab" aria-selected={tab === 'chat'} class={tab === 'chat' ? 'is-active' : ''} onClick={() => setTab('chat')}>
            Agent Chat <span class="mono">(TUI)</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'code'} class={tab === 'code' ? 'is-active' : ''} onClick={() => setTab('code')}>
            Code &amp; Diff
          </button>
        </div>
        <span class="workspace-branch mono">{branch}</span>
      </header>
      <div class="workspace-card-body">
        {tab === 'chat' ? (
          <AgentChat messages={messages} busy={busy} onApply={onApply} onRender={onRender} onClear={onClear} />
        ) : (
          <CodeCard
            file={file}
            content={content}
            onChange={onChange}
            onSave={onSave}
            diff={diff}
            onToggleDiff={onToggleDiff}
            status={status}
            branch={branch}
            compact
          />
        )}
      </div>
    </section>
  );
}
