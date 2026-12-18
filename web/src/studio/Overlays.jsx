import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { saveSettings, connectProvider, activateProvider, disconnectProvider, providerModels } from '../lib/api.js';

function Sheet({ title, kicker, onClose, children }) {
  return (
    <div class="st-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <div class="st-sheet" role="dialog" aria-label={title}>
        <header class="st-sheet-head">
          <div><span>{kicker}</span><h2>{title}</h2></div>
          <button type="button" onClick={onClose} aria-label="Close"><Icon name="close" size={14} /></button>
        </header>
        <div class="st-sheet-body-scroll">{children}</div>
      </div>
    </div>
  );
}

export function SettingsSheet({ open, onClose, initial, providers = [], onSaved }) {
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
    if (!open || !provider) return;
    let alive = true;
    providerModels(provider).then((data) => { if (alive) setModels(data.models || []); }).catch(() => {});
    return () => { alive = false; };
  }, [open, provider]);

  if (!open) return null;

  const run = async (fn, success) => {
    setBusy(true); setMessage('');
    try { const result = await fn(); setMessage(success || 'Saved.'); onSaved?.(result); return result; }
    catch (error) { setMessage(error.message || 'Could not save.'); return null; }
    finally { setBusy(false); }
  };

  const connect = async (event) => {
    event.preventDefault();
    const key = apiKey.trim();
    if (!key) { setMessage('Enter a provider API key.'); return; }
    const result = await run(() => connectProvider(provider, key), 'Provider connected.');
    if (result) { setModels(result.models || []); setModel(result.model || ''); setApiKey(''); }
  };

  return (
    <Sheet title="Provider & Model" kicker="CONFIGURATION" onClose={onClose}>
      <div class="st-provider-grid">
        {available.map((item) => (
          <button key={item.id} type="button" class={`st-provider ${provider === item.id ? 'is-active' : ''}`} onClick={() => setProvider(item.id)}>
            <span>{item.name}</span>{item.freeTier ? <em>free</em> : null}
          </button>
        ))}
      </div>
      <div class="st-field"><label>ACTIVE · {initial?.provider || 'nvidia'} / {initial?.model || 'auto'}</label></div>
      <form onSubmit={connect}>
        <div class="st-field"><label>API KEY {selected?.hasKey ? '· STORED' : '· NOT SET'}</label><input type="password" value={apiKey} onInput={(event) => setApiKey(event.currentTarget.value)} placeholder={selected?.hasKey ? 'Leave blank to keep stored key' : `API key ${selected?.name || provider}`} autocomplete="off" /></div>
        <div class="st-row">
          <button type="button" class="st-btn" onClick={() => run(() => disconnectProvider(provider), 'Provider disconnected.')} disabled={busy || !selected?.hasKey}>Disconnect</button>
          <button type="submit" class="st-btn is-primary" disabled={busy}>{busy ? 'Working…' : 'Connect'}</button>
        </div>
      </form>
      <div class="st-row"><span class="st-kicker">MODEL</span><button type="button" class="st-btn" onClick={() => run(() => saveSettings({ provider, model: '' }), 'Auto route active.')} disabled={busy}>Auto route</button></div>
      <div class="st-model-list">
        {models.map((item) => (
          <button key={item.id || item.name} type="button" class={`st-model-option ${model === (item.id || item.name) ? 'is-active' : ''}`} onClick={() => { const next = item.id || item.name; setModel(next); run(() => activateProvider(provider, next), `Active model: ${next}`); }}>
            <span>{item.name || item.id}</span><em>{item.freeTier ? 'free' : ''}</em>
          </button>
        ))}
        {!models.length ? <div class="st-empty-small">Select a provider to load models.</div> : null}
      </div>
      {message ? <div class="st-kicker" style="margin-top:12px;color:var(--muted)">{message}</div> : null}
    </Sheet>
  );
}

export function StatusSheet({ open, onClose, config, status, tools = [], graph, sessionsCount = 0, modelsCount = 0 }) {
  if (!open) return null;
  const rows = [
    ['Version', config?.version || '—'], ['Provider', status?.provider || '—'],
    ['Model', status?.model || '—'], ['Online', status?.online ? 'yes' : 'no'],
    ['Platform', status?.platform || '—'], ['Node', status?.node || '—'],
    ['Sessions', sessionsCount], ['Models', modelsCount],
    ['Tools', tools.length], ['Graph', graph?.nodes ? `${graph.nodes} nodes` : '—'],
  ];
  return (
    <Sheet title="Runtime & Agent" kicker="SYSTEM VITALS" onClose={onClose}>
      <div class="st-stat-grid">{rows.map(([label, value]) => <div key={label} class="st-stat"><span>{label}</span><strong>{String(value)}</strong></div>)}</div>
      <div class="st-field"><label>PROVIDER KEYS</label><div class="st-quick">{(status?.providers || []).map((item) => <span key={item.id || item} class="st-chip">{item.name || item}</span>)}</div></div>
    </Sheet>
  );
}

export function SessionSheet({ open, onClose, sessions = [], sessionId, onNew, onOpen, onDelete }) {
  if (!open) return null;
  return (
    <Sheet title="Sessions" kicker="WORKSPACE HISTORY" onClose={onClose}>
      <div class="st-row"><button type="button" class="st-btn is-primary" onClick={onNew}>New session</button></div>
      <div class="st-session-list">
        {sessions.map((item) => (
          <button key={item.id} type="button" class={`st-session ${sessionId === item.id ? 'is-active' : ''}`} onClick={() => onOpen?.(item.id)}>
            <span>{item.title && item.title !== 'Sesi baru' ? item.title : 'New session'}</span>
            <small>{item.count || 0} msg</small>
            <span role="button" tabindex="0" onClick={(event) => { event.stopPropagation(); onDelete?.(item.id); }}><Icon name="trash" size={11} /></span>
          </button>
        ))}
        {!sessions.length ? <div class="st-empty-small">No saved sessions.</div> : null}
      </div>
    </Sheet>
  );
}
