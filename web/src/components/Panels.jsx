import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { saveSettings } from '../lib/api.js';

const PROVIDERS = [
  { value: 'nvidia', label: 'NVIDIA NIM' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'gemini', label: 'Google Gemini' },
  { value: 'groq', label: 'Groq' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'mistral', label: 'Mistral' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'xai', label: 'xAI' },
];

export function SettingsPanel({ open, onClose, initial, onSaved }) {
  const [provider, setProvider] = useState('nvidia');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [keySet, setKeySet] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!open || !initial) return;
    setProvider(initial.provider || 'nvidia');
    setModel(initial.model || '');
    setKeySet(Boolean(initial.keySet));
    setApiKey('');
    setMessage('');
  }, [open, initial]);

  if (!open) return null;

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    try {
      const result = await saveSettings({ provider, model, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) });
      setKeySet(Boolean(apiKey.trim()) || keySet);
      setApiKey('');
      setMessage(result.verified ? 'Provider terverifikasi.' : 'Pengaturan disimpan.');
      onSaved?.(result);
    } catch (error) {
      setMessage(error.message || 'Gagal menyimpan pengaturan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div class="panel-pop glass" role="dialog" aria-label="Settings">
      <header class="panel-pop-head">
        <div>
          <div class="panel-kicker">CONFIGURATION</div>
          <h2>Model &amp; Provider</h2>
        </div>
        <button type="button" class="icon-btn" onClick={onClose} aria-label="Close settings"><Icon name="close" size={15} /></button>
      </header>
      <form class="panel-form" onSubmit={submit}>
        <label>
          <span>Provider</span>
          <select value={provider} onInput={(event) => setProvider(event.currentTarget.value)}>
            {PROVIDERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <label>
          <span>Model</span>
          <input value={model} onInput={(event) => setModel(event.currentTarget.value)} placeholder="mis. claude-3-5-sonnet / gpt-4.1 / auto" autocomplete="off" />
        </label>
        <label>
          <span>API key {keySet ? <em class="key-state">sudah tersimpan</em> : <em class="key-state is-empty">belum ada</em>}</span>
          <input type="password" value={apiKey} onInput={(event) => setApiKey(event.currentTarget.value)} placeholder={keySet ? 'Kosongkan untuk mempertahankan key' : 'Masukkan API key provider'} autocomplete="off" />
        </label>
        <div class="panel-actions">
          <button type="button" class="ghost-btn" onClick={onClose}>Batal</button>
          <button type="submit" class="primary-btn" disabled={saving}>{saving ? 'Menyimpan...' : 'Simpan'}</button>
        </div>
        {message ? <p class="panel-message">{message}</p> : null}
      </form>
    </div>
  );
}

export function StatusPanel({ open, onClose, config, toolsData, graph, sessionsCount, modelsCount, onRefresh }) {
  if (!open) return null;
  const tools = Array.isArray(toolsData) ? toolsData : toolsData?.tools || [];
  const providers = config?.providers || [];
  const rows = [
    ['Version', config?.version || '—'],
    ['Platform', config?.platform || '—'],
    ['Node', config?.node || '—'],
    ['CPU', config?.cpuPct != null ? `${config.cpuPct}% · ${config.cpuCores || '—'} cores` : '—'],
    ['Memory', config?.memUsedGB != null ? `${config.memUsedGB} / ${config.memTotalGB} GB` : '—'],
    ['Disk free', config?.diskFreeGB != null ? `${config.diskFreeGB} GB` : '—'],
    ['Sculta', config?.sculta ? 'available' : 'not installed'],
    ['Sessions', sessionsCount ?? '—'],
    ['Models', modelsCount ?? '—'],
    ['Graph', graph?.nodes != null ? `${graph.nodes} nodes · ${graph.edges || 0} edges` : (graph?.ok ? 'ready' : '—')],
  ];
  return (
    <div class="panel-pop glass" role="dialog" aria-label="System status">
      <header class="panel-pop-head">
        <div>
          <div class="panel-kicker">SYSTEM STATUS</div>
          <h2>Runtime &amp; Agent</h2>
        </div>
        <div class="panel-head-actions">
          <button type="button" class="icon-btn" onClick={onRefresh} aria-label="Refresh status"><Icon name="refresh" size={14} /></button>
          <button type="button" class="icon-btn" onClick={onClose} aria-label="Close status"><Icon name="close" size={15} /></button>
        </div>
      </header>
      <div class="status-grid">
        {rows.map(([label, value]) => (
          <div key={label} class="status-row">
            <span>{label}</span>
            <b class="mono">{value}</b>
          </div>
        ))}
      </div>
      <div class="status-block">
        <div class="panel-label">Provider keys</div>
        <div class="provider-grid">
          {providers.map((item) => (
            <span key={item.key} class={`provider-chip ${item.set ? 'is-set' : ''}`}>
              <span class="provider-dot" />
              {item.key.replace(/_API_KEY$/, '')}
            </span>
          ))}
        </div>
      </div>
      <div class="status-block">
        <div class="panel-label">Agent tools <span class="mono">{tools.length || '—'}</span></div>
        <div class="tool-list">
          {tools.slice(0, 12).map((tool) => (
            <span key={tool.name || tool} class="tool-chip">{tool.name || tool}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AgentStream({ open, onClose, lines, busy }) {
  const scroll = useRef(null);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [lines]);
  if (!open) return null;
  return (
    <section class="agent-stream glass" aria-label="Agent stream">
      <header class="agent-head">
        <div class="agent-title">
          <span class={`status-dot ${busy ? 'is-live' : ''}`} />
          <span>AGENT STREAM</span>
          <span class="mono agent-state">{busy ? 'running' : 'idle'}</span>
        </div>
        <button type="button" class="icon-btn" onClick={onClose} aria-label="Close agent stream"><Icon name="close" size={13} /></button>
      </header>
      <div ref={scroll} class="agent-lines">
        {lines.length ? lines.map((line, index) => (
          <div key={`${line.kind}-${index}`} class={`agent-line is-${line.kind}`}>
            <span class="agent-prefix mono">{line.kind === 'user' ? '›' : line.kind === 'assistant' ? '◆' : line.kind === 'error' ? '!' : '·'}</span>
            <span>{line.text}</span>
          </div>
        )) : <div class="agent-empty">Kirim prompt untuk memulai sesi agent.</div>}
      </div>
    </section>
  );
}

export function TerminalPanel({ open, onClose, output, command, setCommand, onRun, busy }) {
  const scroll = useRef(null);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [output]);
  if (!open) return null;
  return (
    <section class="terminal-panel glass" aria-label="Terminal">
      <header class="agent-head">
        <div class="agent-title"><Icon name="terminal" size={13} /><span>TERMINAL</span><span class="mono agent-state">bash</span></div>
        <button type="button" class="icon-btn" onClick={onClose} aria-label="Close terminal"><Icon name="close" size={13} /></button>
      </header>
      <div ref={scroll} class="terminal-output mono">
        {output.length ? output.map((line, index) => <div key={index} class={line.stream === 'stderr' ? 'is-error' : ''}>{line.text}</div>) : <div class="agent-empty">Belum ada output.</div>}
      </div>
      <form class="terminal-input" onSubmit={(event) => { event.preventDefault(); onRun?.(command); }}>
        <span class="mono">$</span>
        <input value={command} onInput={(event) => setCommand(event.currentTarget.value)} placeholder="npm test" spellcheck={false} autocomplete="off" />
        <button type="submit" class="primary-btn" disabled={busy || !command.trim()}>{busy ? 'Running' : 'Run'}</button>
      </form>
    </section>
  );
}
