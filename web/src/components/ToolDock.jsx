import { Icon } from '../icons.jsx';

export default function ToolDock({
  mode,
  setMode,
  onGenerate,
  onSelect,
  onTransform,
  onToggleWireframe,
  wireframe,
  onOpenExplorer,
  onSettings,
  collapsed,
  onToggleCollapse,
}) {
  const tools = [
    { name: 'cursor', label: 'Select / inspect', active: mode === '3d', onClick: onSelect },
    { name: 'cube', label: 'Generate mesh', active: false, onClick: onGenerate },
    { name: 'move', label: 'Transform / orbit', active: mode === 'split', onClick: onTransform },
    { name: 'wireframe', label: 'Toggle wireframe', active: wireframe, onClick: onToggleWireframe },
    { name: 'code', label: 'Code Agent', active: mode === 'code', onClick: () => setMode('code') },
    { name: 'folder', label: 'Scene, files, sessions', active: false, onClick: onOpenExplorer },
    { name: 'settings', label: 'Settings', active: false, onClick: onSettings },
  ];
  return (
    <nav class={`tool-dock glass ${collapsed ? 'is-collapsed' : ''}`} aria-label="Spatial tools">
      <button type="button" class="dock-collapse" onClick={onToggleCollapse} title={collapsed ? 'Expand tools' : 'Collapse tools'} aria-label={collapsed ? 'Expand tools' : 'Collapse tools'}>
        <Icon name={collapsed ? 'menu' : 'chevron'} size={12} />
      </button>
      {!collapsed ? tools.map((tool) => (
        <button
          key={tool.name}
          type="button"
          class={`tool-btn ${tool.active ? 'is-active' : ''}`}
          onClick={tool.onClick}
          title={tool.label}
          aria-label={tool.label}
        >
          <Icon name={tool.name} size={16} />
        </button>
      )) : null}
    </nav>
  );
}
