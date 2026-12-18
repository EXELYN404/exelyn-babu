import { Icon } from '../icons.jsx';

const ACTIONS = [
  { key: 'mesh', label: 'Generate Mesh', icon: 'sparkle' },
  { key: 'refactor', label: 'Refactor Code', icon: 'code' },
  { key: 'export', label: 'Export GLTF', icon: 'export' },
  { key: 'run', label: 'Run Command', icon: 'terminal' },
];

export default function CommandBar({ prompt, setPrompt, onSubmit, onAction, busy, inputRef, compact = false }) {
  return (
    <div class={`command-wrap ${compact ? 'is-compact' : ''}`}>
      <form
        class="command-pill glass"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit?.();
        }}
      >
        <span class="command-icon"><Icon name="sparkle" size={15} /></span>
        <input
          ref={inputRef}
          class="command-input"
          value={prompt}
          onInput={(event) => setPrompt(event.currentTarget.value)}
          placeholder={compact ? 'Describe 3D or code changes... (⌘K)' : 'Describe 3D geometry, shader, or code changes... (⌘K)'}
          autocomplete="off"
          spellcheck={false}
          aria-label="Agent prompt"
        />
        <button type="submit" class={`command-send ${busy ? 'is-busy' : ''}`} disabled={busy || !prompt.trim()} aria-label="Send prompt">
          <Icon name="arrow" size={15} />
        </button>
      </form>
      <div class="quick-chips">
        {ACTIONS.map((action) => (
          <button key={action.key} type="button" class="quick-chip glass" onClick={() => onAction?.(action.key)}>
            <Icon name={action.icon} size={11} />
            <span>{action.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
