import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { saveSettings, connectProvider, activateProvider, disconnectProvider, providerModels } from '../lib/api.js';

export function SettingsPanel({ open, onClose, initial, providers = [], onSaved }) {
  const [provider, setProvider] = useState('nvidia');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [models, setModels] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const selected = providers.find((item) => item.id === provider);
  const available = providers.filter((item) => !item.retired);

  useEffect(() => {
    if (!open) return;
    setProvider(initial?.provider || 'nvidia');
    setModel(initial?.model || '');
    setApiKey('');
    setModels([]);
    setMessage('');
  }, [open, initial]);

  useEffect(() => {
    if (!open || !selected) return;
    let alive = true;
    setModels([]);
    providerModels(selected.id)
      .then((data) => { if (alive) setModels(data.models || []); })
      .catch(() => {});
    return () => { alive = false; };
  }, [open, provider]);

  if (!open) return null;

  const run = async (fn, success) => {
    setBusy(true);
    setMessage('');
    try {
      const result = await fn();
      setMessage(success || 'Pengaturan disimpan.');
      onSaved?.(result);
      return result;
    } catch (error) {
      setMessage(error.message || 'Gagal menyimpan pengaturan.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const connect = async (event) => {
    event.preventDefault();
    const key = apiKey.trim();
    if (!key) { setMessage('Masukkan API key provider.'); return; }
    const result = await run(() => connectProvider(provider, key), 'Provider terhubung dan model aktif dipilih.');
    if (result) {
      setModels(result.models || []);
      setModel(result.model || '');
      setApiKey('');
    }
  };

  const chooseAuto = () => run(async () => {
    const result = await saveSettings({ provider, model: '' });
    setModel('');
    return result;
  }, 'Mode Auto aktif. Router memilih model sesuai peran.');

  const chooseModel = (next) => {
    setModel(next);
    run(() => activateProvider(provider, next), `Model aktif: ${next}`);
  };

  const disconnect = () => run(async () => {
    const result = await disconnectProvider(provider);
    setApiKey('');
    return result;
  }, 'Provider diputuskan.');

  return (
    <div class="panel-pop glass" role="dialog" aria-label="Settings">
      <header class="panel-pop-head">
        <div>
          <div class="panel-kicker">CONFIGURATION</div>
          <h2>Provider &amp; Model</h2>
        </div>
        <button type="button" class="icon-btn" onClick={onClose} aria-label="Close settings"><Icon name="close" size={15} /></button>
      </header>

      <div class="provider-picker">
        {available.map((item) => (
          <button key={item.id} type="button" class={`provider-option ${provider === item.id ? 'is-active' : ''}`} onClick={() => setProvider(item.id)}>
            <span class={`provider-dot ${item.hasKey || item.local ? 'is-set' : ''}`} />
            <span>{item.name}</span>
            {item.freeTier ? <em class="mono">free</em> : null}
          </button>
        ))}
      </div>

      <div class="settings-active mono">
        active: {initial?.provider || 'nvidia'} / {initial?.model || 'auto'}
      </div>

      <form class="panel-form" onSubmit={connect}>
        <label>
          <span>API key {selected?.hasKey ? <em class="key-state">sudah tersimpan</em> : <em class="key-state is-empty">belum ada</em>}</span>
          <input type="password" value={apiKey} onInput={(event) => setApiKey(event.currentTarget.value)} placeholder={selected?.hasKey ? 'Kosongkan untuk mempertahankan key' : `API key ${selected?.name || provider}`} autocomplete="off" />
        </label>
        <div class="panel-actions">
          <button type="button" class="ghost-btn" onClick={disconnect} disabled={busy || !selected?.hasKey}>Disconnect</button>
          <button type="submit" class="primary-btn" disabled={busy}>{busy ? 'Menghubungkan...' : 'Connect'}</button>
        </div>
      </form>

      <div class="settings-model-head">
        <span class="panel-label">Model</span>
        <button type="button" class="ghost-btn is-small" onClick={chooseAuto} disabled={busy}>Auto route</button>
      </div>
      <div class="settings-models">
        <button type="button" class={`settings-model-row ${!model ? 'is-active' : ''}`} onClick={chooseAuto}>
          <span class="mono">auto</span><span>Router memilih model per peran</span>
        </button>
        {models.length ? models.slice(0, 80).map((item) => (
          <button key={item.id} type="button" class={`settings-model-row ${model === item.id ? 'is-active' : ''}`} onClick={() => chooseModel(item.id)}>
            <span class="mono">{item.id}</span>
            <span>{item.free ? 'free' : item.tools === false ? 'no-tools' : 'ready'}</span>
          </button>
        )) : <div class="panel-empty">Muat model dengan Connect, atau isi model manual di bawah.</div>}
      </div>
      <div class="settings-manual">
        <input value={model} onInput={(event) => setModel(event.currentTarget.value)} placeholder="model id manual" autocomplete="off" />
        <button type="button" class="primary-btn" onClick={() => model.trim() && chooseModel(model.trim())} disabled={busy || !model.trim()}>Activate</button>
      </div>
      {message ? <p class="panel-message">{message}</p> : null}
    </div>
  );
}

export function StatusPanel({ open, onClose, config, statusData, toolsData, graph, sessionsCount, modelsCount, onRefresh }) {
  if (!open) return null;
  const tools = Array.isArray(toolsData) ? toolsData : toolsData?.tools || [];
  const providers = config?.providers || [];
  const rows = [
    ['Version', statusData?.version || config?.version || '—'],
    ['Provider', statusData?.provider || config?.model || '—'],
    ['Model', statusData?.model || '—'],
    ['Online', statusData?.online ? 'yes' : 'no'],
    ['Platform', config?.platform || statusData?.platform || '—'],
    ['Node', config?.node || statusData?.node || '—'],
    ['CPU', config?.cpuPct != null ? `${config.cpuPct}% · ${config.cpuCores || '—'} cores` : '—'],
    ['Memory', config?.memUsedGB != null ? `${config.memUsedGB} / ${config.memTotalGB} GB` : '—'],
    ['Disk free', config?.diskFreeGB != null ? `${config.diskFreeGB} GB` : '—'],
    ['Sculta', config?.sculta ? 'available' : 'not installed'],
    ['Sessions', sessionsCount ?? '—'],
    ['Models', modelsCount ?? '—'],
    ['Tools', statusData?.toolCount ?? tools.length ?? '—'],
    ['Toolsets', statusData?.toolsetCount ?? '—'],
    ['Skills', statusData?.skillCount ?? '—'],
    ['Daemon', statusData?.daemon ? 'running' : 'stopped'],
    ['Ambient', statusData?.ambient?.active ? 'active' : 'inactive'],
    ['Graph', graph?.nodes != null ? `${graph.nodes} nodes · ${graph.edges || 0} edges` : (graph?.ok ? 'ready' : '—')],
  ];
  return (
    <div class="panel-pop glass" role="dialog" aria-label="System status">
      <header class="panel-pop-head">
        <div>
          <div class="panel-kicker">SYSTEM VITALS</div>
          <h2>Runtime &amp; Agent</h2>
        </div>
        <div class="panel-head-actions">
          <button type="button" class="icon-btn" onClick={onRefresh} aria-label="Refresh status"><Icon name="refresh" size={14} /></button>
          <button type="button" class="icon-btn" onClick={onClose} aria-label="Close status"><Icon name="close" size={15} /></button>
        </div>
      </header>
      <div class="status-grid">
        {rows.map(([label, value]) => (
          <div key={label} class="status-row"><span>{label}</span><b class="mono">{value}</b></div>
        ))}
      </div>
      <div class="status-block">
        <div class="panel-label">Provider keys</div>
        <div class="provider-grid">
          {providers.map((item) => (
            <span key={item.key || item.id} class={`provider-chip ${item.set || item.hasKey ? 'is-set' : ''}`}>
              <span class="provider-dot" />{item.name || item.key}
            </span>
          ))}
        </div>
      </div>
      <div class="status-block">
        <div class="panel-label">Agent tools <span class="mono">{tools.length || '—'}</span></div>
        <div class="tool-list">
          {tools.slice(0, 18).map((tool) => <span key={tool.name || tool} class="tool-chip">{tool.name || tool}</span>)}
        </div>
      </div>
    </div>
  );
}

export function SessionPanel({ open, onClose, sessions = [], sessionId, onNew, onOpen, onDelete }) {
  if (!open) return null;
  return (
    <div class="panel-pop glass session-pop" role="dialog" aria-label="Sessions">
      <header class="panel-pop-head">
        <div><div class="panel-kicker">SESSION HISTORY</div><h2>Saved Sessions</h2></div>
        <button type="button" class="icon-btn" onClick={onClose} aria-label="Close sessions"><Icon name="close" size={15} /></button>
      </header>
      <button type="button" class="new-session-btn" onClick={onNew}><Icon name="plus" size={12} />New Session</button>
      <div class="session-list">
        {sessions.length ? sessions.map((item) => (
          <div key={item.id} class={`session-row ${sessionId === item.id ? 'is-active' : ''}`}>
            <button type="button" class="session-main" onClick={() => onOpen(item.id)}>
              <span class="session-title">{item.title || 'Sesi'}</span>
              <span class="session-meta mono">{item.count || 0} msg</span>
            </button>
            <button type="button" class="session-delete" onClick={() => onDelete(item.id)} title="Delete session" aria-label="Delete session"><Icon name="close" size={10} /></button>
          </div>
        )) : <div class="panel-empty">No saved session yet.</div>}
      </div>
    </div>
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
        <div class="agent-title"><Icon name="terminal" size={13} /><span>TERMINAL / SHELL</span><span class="mono agent-state">bash</span></div>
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
