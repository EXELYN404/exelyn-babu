import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, KeyRound, Loader2, PlugZap, ShieldCheck, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Provider } from "../lib/types";
import { api } from "../lib/api";
import { SettingsPanel, type SettingsSection, type SettingsValues } from "./design-for-ai/settings-panel";
import { Badge, IconButton, SectionLabel, Skeleton, cx } from "./ui";

const sections: SettingsSection[] = [
  {
    id: "workspace",
    label: "Workspace",
    description: "Local preferences for this browser. They do not change the agent runtime.",
    rows: [
      { kind: "toggle", id: "thinking", label: "Show thinking", hint: "Keep reasoning traces visible in the transcript." },
      { kind: "toggle", id: "autoScroll", label: "Follow stream", hint: "Stay pinned to the latest message while the agent writes." },
      { kind: "segmented", id: "density", label: "Density", options: [{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }] },
    ],
  },
  {
    id: "voice",
    label: "Voice",
    description: "Read answers with the local TTS endpoint.",
    rows: [
      { kind: "toggle", id: "autoSpeak", label: "Auto speak", hint: "Read each completed answer aloud." },
      { kind: "select", id: "voice", label: "Voice", options: [{ value: "id-ID-GadisNeural", label: "Indonesian · Gadis" }, { value: "en-US-AriaNeural", label: "English · Aria" }] },
    ],
  },
];

function ProviderRow({ provider, active, onConnect, onDisconnect, onActivate }: { provider: Provider; active: boolean; onConnect: (id: string, key: string) => Promise<void>; onDisconnect: (id: string) => Promise<void>; onActivate: (id: string) => Promise<void> }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const connect = async () => {
    setBusy(true); setError("");
    try { await onConnect(provider.id, key); setKey(""); } catch (err) { setError(err instanceof Error ? err.message : "Connection failed"); }
    finally { setBusy(false); }
  };
  return (
    <div className={cx("rounded-[11px] border p-3", active ? "border-[#d9f99d]/20 bg-[#d9f99d]/[0.035]" : "border-[var(--hairline)] bg-white/[0.018]")}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0"><div className="flex items-center gap-2"><span className="truncate text-[12.5px] font-medium text-[var(--ink)]">{provider.name}</span>{active ? <Badge tone="accent">active</Badge> : provider.hasKey || provider.set ? <Badge tone="success">connected</Badge> : null}</div><div className="mt-0.5 truncate font-mono text-[9px] uppercase tracking-[0.08em] text-[var(--faint)]">{provider.id}{provider.local ? " · local" : ""}{provider.freeTier ? " · free tier" : ""}</div></div>
        {active ? <Check size={14} className="shrink-0 text-[#d9f99d]" /> : <button type="button" onClick={() => void onActivate(provider.id)} className="shrink-0 rounded-[6px] px-2 py-1 font-mono text-[9px] uppercase tracking-[0.08em] text-[var(--muted)] hover:bg-white/[0.06] hover:text-[var(--ink)]">use</button>}
      </div>
      <div className="mt-2 flex gap-1.5">
        <div className="relative min-w-0 flex-1"><KeyRound size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--faint)]" /><input value={key} onChange={(event) => setKey(event.target.value)} type="password" placeholder={provider.hasKey || provider.set ? "replace API key" : "API key"} className="h-8 w-full rounded-[7px] border border-[var(--hairline)] bg-[#0d0d0f] pl-8 pr-2 font-mono text-[10.5px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:border-[var(--hairline-strong)]" /></div>
        <button type="button" disabled={busy || (!key && !(provider.hasKey || provider.set))} onClick={() => void connect()} className="flex h-8 items-center gap-1 rounded-[7px] bg-[#d9f99d] px-2.5 font-mono text-[9px] font-semibold uppercase tracking-[0.08em] text-[#101013] disabled:cursor-not-allowed disabled:opacity-40">{busy ? <Loader2 size={11} className="animate-spin" /> : <PlugZap size={11} />} connect</button>
        {provider.hasKey || provider.set ? <IconButton label={`Disconnect ${provider.name}`} onClick={() => void onDisconnect(provider.id)}><Trash2 size={12} /></IconButton> : null}
      </div>
      {error ? <p className="mt-1.5 text-[10.5px] text-[#f87171]">{error}</p> : null}
    </div>
  );
}

export function SettingsDrawer({ open, onClose, providers, activeProvider, activeModel, onRefresh }: { open: boolean; onClose: () => void; providers: Provider[]; activeProvider: string; activeModel: string; onRefresh: () => Promise<void> | void }) {
  const reduce = useReducedMotion();
  const [tab, setTab] = useState<"providers" | "preferences">("providers");
  const [loading, setLoading] = useState(true);
  const [values, setValues] = useState<SettingsValues>({ thinking: true, autoScroll: true, density: "comfortable", autoSpeak: false, voice: "id-ID-GadisNeural" });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    api.settings().then((data) => {
      if (data && typeof data === "object") setValues((current) => ({ ...current, provider: String(data.provider || activeProvider), model: String(data.model || activeModel) }));
    }).catch(() => {}).finally(() => setLoading(false));
  }, [open, activeProvider, activeModel]);

  const connect = async (id: string, apiKey: string) => { await api.connectProvider({ id, apiKey }); await onRefresh(); };
  const disconnect = async (id: string) => { await api.disconnectProvider(id); await onRefresh(); };
  const activate = async (id: string) => { await api.activateProvider({ id, model: activeModel }); await onRefresh(); };

  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="ex-scrim fixed inset-0 z-50" onClick={onClose} />
          <motion.aside initial={reduce ? { opacity: 0 } : { x: "100%" }} animate={reduce ? { opacity: 1 } : { x: 0 }} exit={reduce ? { opacity: 0 } : { x: "100%" }} transition={reduce ? { duration: 0.12 } : { type: "spring", stiffness: 360, damping: 38 }} className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[460px] flex-col border-l border-[var(--hairline-strong)] bg-[#0b0b0d] shadow-[-32px_0_80px_-32px_rgba(0,0,0,0.95)]">
            <div className="flex h-[64px] shrink-0 items-center justify-between border-b border-[var(--hairline)] px-4"><div><div className="font-display text-[15px] font-medium tracking-[-0.03em] text-[var(--ink)]">Settings</div><div className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">providers · auth · preferences</div></div><IconButton label="Close settings" onClick={onClose}><X size={16} /></IconButton></div>
            <div className="flex shrink-0 gap-1 border-b border-[var(--hairline)] p-2"><button type="button" onClick={() => setTab("providers")} className={cx("rounded-[7px] px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em]", tab === "providers" ? "bg-white/[0.07] text-[var(--ink)]" : "text-[var(--faint)] hover:text-[var(--ink)]")}>Providers</button><button type="button" onClick={() => setTab("preferences")} className={cx("rounded-[7px] px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em]", tab === "preferences" ? "bg-white/[0.07] text-[var(--ink)]" : "text-[var(--faint)] hover:text-[var(--ink)]")}>Preferences</button></div>
            <div className="ex-scroll min-h-0 flex-1 overflow-y-auto p-4">
              {tab === "providers" ? (
                <div className="space-y-3">
                  <div className="rounded-[11px] border border-[var(--hairline)] bg-white/[0.018] p-3"><div className="flex items-center justify-between"><div><SectionLabel>Active connection</SectionLabel><div className="mt-1 font-display text-[16px] font-medium text-[var(--ink)]">{activeProvider}</div><div className="font-mono text-[10px] text-[var(--faint)]">{activeModel || "auto"}</div></div><ShieldCheck size={18} className="text-[#6ee7b7]" /></div></div>
                  {loading ? <div className="space-y-2">{[0, 1, 2, 3].map((item) => <Skeleton key={item} className="h-24" />)}</div> : providers.filter((provider) => !provider.retired).map((provider) => <ProviderRow key={provider.id} provider={provider} active={provider.id === activeProvider} onConnect={connect} onDisconnect={disconnect} onActivate={activate} />)}
                </div>
              ) : (
                <SettingsPanel theme="dark" title="Workspace preferences" description="Small, local choices. The agent runtime stays under the server's control." sections={sections} initialValues={values} accent="#d9f99d" onChange={setValues} onSave={async () => { setSaved(true); window.setTimeout(() => setSaved(false), 1600); }} />
              )}
            </div>
            <div className="flex items-center justify-between border-t border-[var(--hairline)] px-4 py-2.5"><span className="font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--faint)]">{saved ? "saved locally" : "settings are local"}</span><Badge tone="neutral">dark only</Badge></div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}
