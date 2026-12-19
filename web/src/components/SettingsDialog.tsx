import { Check, KeyRound, PlugZap, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { Provider } from "../lib/types";
import { api } from "../lib/api";
import { Badge } from "../affectui/badge";
import { Button } from "../affectui/button";
import { Dialog } from "../affectui/dialog";
import { SegmentedControl } from "../affectui/segmented-control";
import { Select } from "../affectui/select";
import { Switch } from "../affectui/switch";
import { TextField } from "../affectui/text-field";

type Tab = "providers" | "preferences";
type Values = { thinking: boolean; autoScroll: boolean; density: string; autoSpeak: boolean; voice: string };

function ProviderRow({ provider, active, onConnect, onDisconnect, onActivate }: { provider: Provider; active: boolean; onConnect: (id: string, key: string) => Promise<void>; onDisconnect: (id: string) => Promise<void>; onActivate: (id: string) => Promise<void> }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const connect = async () => {
    setBusy(true); setError("");
    try { await onConnect(provider.id, key); setKey(""); } catch (err) { setError(err instanceof Error ? err.message : "Connection failed"); } finally { setBusy(false); }
  };
  return (
    <div className="provider-row" data-active={active || undefined}>
      <div className="provider-head">
        <div style={{ minWidth: 0 }}>
          <div className="provider-name">{provider.name}{active ? <Check size={12} style={{ color: "var(--success)" }} /> : null}{provider.hasKey || provider.set ? <Badge tone="success" size="sm">connected</Badge> : null}</div>
          <div className="provider-id">{provider.id}{provider.local ? " · local" : ""}{provider.freeTier ? " · free tier" : ""}</div>
        </div>
        {!active && (provider.hasKey || provider.set || provider.local) ? <Button variant="ghost" size="sm" onClick={() => void onActivate(provider.id)}>Use</Button> : null}
      </div>
      <div className="provider-key">
        <TextField value={key} onChange={(event) => setKey(event.target.value)} type="password" size="sm" placeholder={provider.hasKey || provider.set ? "Replace API key" : "API key"} prefix={<KeyRound size={12} />} aria-label={`${provider.name} API key`} />
        <Button variant="secondary" size="sm" icon={<PlugZap size={12} />} loading={busy} disabled={!key && !(provider.hasKey || provider.set)} onClick={() => void connect()}>Connect</Button>
        {provider.hasKey || provider.set ? <Button variant="ghost" size="sm" icon={<Trash2 size={12} />} onClick={() => void onDisconnect(provider.id)} aria-label={`Disconnect ${provider.name}`} /> : null}
      </div>
      {error ? <p style={{ margin: "6px 0 0", fontSize: 10.5, color: "var(--danger)" }}>{error}</p> : null}
    </div>
  );
}

export function SettingsDialog({ open, onClose, providers, activeProvider, activeModel, onRefresh }: { open: boolean; onClose: () => void; providers: Provider[]; activeProvider: string; activeModel: string; onRefresh: () => Promise<void> | void }) {
  const [tab, setTab] = useState<Tab>("providers");
  const [loading, setLoading] = useState(true);
  const [values, setValues] = useState<Values>({ thinking: true, autoScroll: true, density: "comfortable", autoSpeak: false, voice: "id-ID-GadisNeural" });

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    api.settings().then((data) => {
      if (data && typeof data === "object") setValues((current) => ({ ...current, density: String(data.density || current.density), autoSpeak: Boolean(data.autoSpeak), voice: String(data.voice || current.voice), thinking: data.thinking !== false, autoScroll: data.autoScroll !== false }));
    }).catch(() => {}).finally(() => setLoading(false));
  }, [open]);

  const connect = async (id: string, apiKey: string) => { await api.connectProvider({ id, apiKey }); await onRefresh(); };
  const disconnect = async (id: string) => { await api.disconnectProvider(id); await onRefresh(); };
  const activate = async (id: string) => { await api.activateProvider({ id, model: activeModel }); await onRefresh(); };
  const save = async (next: Values) => { setValues(next); await api.saveSettings(next).catch(() => {}); };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }} title="Settings" description="Provider connections and local preferences." size="lg">
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <SegmentedControl options={[{ value: "providers", label: "Providers" }, { value: "preferences", label: "Preferences" }]} value={tab} onChange={(value) => setTab(value as Tab)} variant="tray" fullWidth />
        {tab === "providers" ? (
          <div className="settings-stack">
            <div className="settings-active"><div><div className="settings-active-label">Active connection</div><div className="settings-active-value">{activeProvider}</div></div><Badge tone="success" dot>{activeModel || "auto"}</Badge></div>
            {loading ? <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>{[0, 1, 2, 3].map((item) => <div key={item} style={{ height: 82, borderRadius: 11, background: "rgba(255,255,255,.03)" }} />)}</div> : providers.filter((provider) => !provider.retired).map((provider) => <ProviderRow key={provider.id} provider={provider} active={provider.id === activeProvider} onConnect={connect} onDisconnect={disconnect} onActivate={activate} />)}
          </div>
        ) : (
          <div className="settings-stack">
            <div className="settings-section">
              <div className="settings-section-title">Workspace</div>
              <div className="settings-section-copy">Local browser preferences. The agent runtime stays under server control.</div>
              <Switch label="Show thinking" description="Keep reasoning traces visible in the transcript." checked={values.thinking} onChange={(event) => void save({ ...values, thinking: event.target.checked })} />
              <Switch label="Follow stream" description="Stay pinned to the latest message while the agent writes." checked={values.autoScroll} onChange={(event) => void save({ ...values, autoScroll: event.target.checked })} />
              <Select label="Density" options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} value={values.density} onChange={(value) => void save({ ...values, density: value })} />
            </div>
            <div className="settings-section">
              <div className="settings-section-title">Voice</div>
              <div className="settings-section-copy">Read answers with the local TTS endpoint.</div>
              <Switch label="Auto speak" description="Read each completed answer aloud." checked={values.autoSpeak} onChange={(event) => void save({ ...values, autoSpeak: event.target.checked })} />
              <Select label="Voice" options={[{ value: "id-ID-GadisNeural", label: "Indonesian · Gadis" }, { value: "en-US-AriaNeural", label: "English · Aria" }]} value={values.voice} onChange={(value) => void save({ ...values, voice: value })} />
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
