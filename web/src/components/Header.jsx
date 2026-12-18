import { BrandMark, Icon } from '../icons.jsx';

const MODES = [
  { value: 'agent', full: 'Agent', short: 'Agent' },
  { value: 'code', full: 'Code', short: 'Code' },
  { value: '3d', full: '3D Studio', short: '3D' },
];

export default function Header({
  mode,
  setMode,
  model,
  onModel,
  onSettings,
  onStatus,
  onToggleSidebar,
  onContext,
  contextLabel,
  contextIcon,
  busy,
  statusOk = true,
}) {
  return (
    <header class="app-header">
      <div class="header-left">
        <button type="button" class="header-icon" onClick={onToggleSidebar} title="Toggle sidebar" aria-label="Toggle sidebar">
          <Icon name="panelLeft" size={16} />
        </button>
        <button type="button" class="brand" onClick={onStatus} title="System status">
          <span class={`status-dot ${statusOk ? 'is-live' : ''}`} />
          <BrandMark size={18} />
          <span class="brand-name">EXELYN AI</span>
        </button>
      </div>

      <nav class="mode-switch" aria-label="Workspace mode">
        {MODES.map((item) => (
          <button
            key={item.value}
            type="button"
            class={`mode-btn ${mode === item.value ? 'is-active' : ''}`}
            onClick={() => setMode(item.value)}
            aria-pressed={mode === item.value}
          >
            <span class="mode-full">{item.full}</span>
            <span class="mode-short">{item.short}</span>
          </button>
        ))}
      </nav>

      <div class="header-right">
        <button type="button" class="model-pill" onClick={onModel} title="Provider and model">
          <Icon name="sparkle" size={12} />
          <span class="model-name">{model || 'auto'}</span>
          <Icon name="chevron" size={10} />
        </button>
        <button type="button" class="context-btn" onClick={onContext} disabled={busy && mode === 'agent'} title={contextLabel}>
          <Icon name={contextIcon || 'save'} size={12} />
          <span>{contextLabel}</span>
        </button>
        <button type="button" class="header-icon" onClick={onSettings} title="Settings" aria-label="Settings">
          <Icon name="settings" size={16} />
        </button>
      </div>
    </header>
  );
}
