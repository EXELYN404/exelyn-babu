import { Icon } from '../icons.jsx';

export default function ToolDock({ mode, setMode, onSettings, onToggleDiff, onFocusFiles }) {
  const tools = [
    { name: 'cursor', label: 'Select', active: mode === '3d', onClick: () => setMode('3d') },
    { name: 'cube', label: 'Mesh / Primitive', active: mode === '3d', onClick: () => setMode('3d') },
    { name: 'move', label: 'Transform / Move', active: mode === 'split', onClick: () => setMode('split') },
    { name: 'wireframe', label: 'Wireframe / Diff', active: false, onClick: onToggleDiff },
    { name: 'code', label: 'Code Agent', active: mode === 'code', onClick: () => setMode('code') },
    { name: 'folder', label: 'File Tree', active: false, onClick: onFocusFiles },
    { name: 'settings', label: 'Settings', active: false, onClick: onSettings },
  ];
  return (
    <nav class="tool-dock glass" aria-label="Spatial tools">
      {tools.map((tool) => (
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
      ))}
    </nav>
  );
}
