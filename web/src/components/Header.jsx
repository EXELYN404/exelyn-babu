import { BrandMark, Icon } from '../icons.jsx';

const MODES = [
  { value: '3d', full: '3D Studio', short: '3D' },
  { value: 'code', full: 'Code Agent', short: 'Code' },
  { value: 'split', full: 'Split', short: 'Split' },
];

export default function Header({ mode, setMode, model, onSettings, onModel, onStatus, onSessions, onExport, busy, statusOk = true }) {
  return (
    <>
      <header class="topbar glass">
        <div class="brand">
          <span class={`status-dot ${statusOk ? 'is-live' : ''}`} />
          <BrandMark size={17} />
          <span class="brand-name">EXELYN AI</span>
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

        <div class="topbar-right">
          <button type="button" class="model-pill" onClick={onModel || onSettings} title="Model and provider settings">
            <span class="model-spark"><Icon name="sparkle" size={11} /></span>
            <span class="model-name">{model || 'auto'}</span>
            <Icon name="chevron" size={10} />
          </button>
          <button type="button" class="export-btn" onClick={onExport} disabled={busy} title="Download the active GLB. Deploy via Docker or the deploy scripts.">
            <span>{busy ? 'Working' : 'Export GLB'}</span>
            <Icon name="export" size={12} />
          </button>
        </div>
      </header>

      <div class="utility-pills" aria-label="Utility">
        <button type="button" class="utility-btn glass" onClick={onSettings} title="Settings" aria-label="Settings">
          <Icon name="sliders" size={16} />
        </button>
        <button type="button" class="utility-btn glass" onClick={onStatus} title="System status" aria-label="System status">
          <Icon name="grid" size={16} />
        </button>
      </div>

      <div class="mobile-utility">
        <button type="button" class="utility-btn glass" onClick={onSettings} title="Settings" aria-label="Settings">
          <Icon name="sliders" size={15} />
        </button>
        <button type="button" class="utility-btn glass" onClick={onSessions || onStatus} title="Sessions and system status" aria-label="Sessions and system status">
          <Icon name="user" size={15} />
        </button>
      </div>
    </>
  );
}
