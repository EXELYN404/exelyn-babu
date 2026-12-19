import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, KeyRound, Loader2, PlugZap, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Provider } from "../lib/types";
import { api } from "../lib/api";
import { SettingsPanel, type SettingsSection, type SettingsValues } from "./design-for-ai/settings-panel";
import { cx } from "./ui";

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
    <div className={cx("rounded-2xl p-3", active ? "bg-white/[0.06]" : "bg-white/[0.03]")}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2"><span className="truncate text-[12.5px] font-medium text-[var(--ink)]">{provider.name}</span>{active ? <Check size={13} className="text-[var(--success)]" /> : provider.hasKey || provider.set ? <span className="text-[10.5px] text-[var(--faint)]">Connected</span> : null}</div>
          <div className="mt-0.5 truncate text-[10.5px] text-[var(--faint)]">{provider.id}{provider.local ? " · local" : ""}{provider.freeTier ? " · free tier" : ""}</div>
        </div>
        {!active && (provider.hasKey || provider.set || provider.local) ? <button type="button" onClick={() => void onActivate(provider.id)} className="shrink-0 rounded-lg px-2 py-1 text-[10.5px] text-[var(--muted)] hover:bg-white/[0.06] hover:text-[var(--ink)]">Use</button> : null}
      </div>
      <div className="mt-2 flex gap-1.5">
        <div className="relative min-w-0 flex-1"><KeyRound size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--faint)]" /><input value={key} onChange={(event) => setKey(event.target.value)} type="password" placeholder={provider.hasKey || provider.set ? "Replace API key" : "API key"} className="h-8 w-full rounded-lg bg-[#0d0d10] pl-8 pr-2 text-[11px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:bg-[#111114]" /></div>
        <button type="button" disabled={busy || (!key && !(provider.hasKey || provider.set))} onClick={() => void connect()} className="flex h-8 items-center gap-1 rounded-lg bg-[var(--ink)] px-2.5 text-[10.5px] font-medium text-[#0b0b0d] disabled:cursor-not-allowed disabled:opacity-30">{busy ? <Loader2 size={11} className="animate-spin" /> : <PlugZap size={11} />} Connect</button>
        {provider.hasKey || provider.set ? <button type="button" aria-label={`Disconnect ${provider.name}`} onClick={() => void onDisconnect(provider.id)} className="grid size-8 place-items-center rounded-lg text-[var(--faint)] hover:bg-white/[0.06] hover:text-[#f87171]"><Trash2 size={12} /></button> : null}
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
          <motion.aside initial={reduce ? { opacity: 0 } : { x: "100%" }} animate={reduce ? { opacity: 1 } : { x: 0 }} exit={reduce ? { opacity: 0 } : { x: "100%" }} transition={reduce ? { duration: 0.12 } : { type: "spring", stiffness: 360, damping: 38 }} className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[440px] flex-col bg-[#0b0b0e] shadow-[-32px_0_80px_-32px_rgba(0,0,0,0.95)]">
            <div className="flex h-12 shrink-0 items-center justify-between px-4"><span className="text-[13px] font-medium text-[var(--ink)]">Settings</span><button type="button" onClick={onClose} aria-label="Close settings" className="grid size-8 place-items-center rounded-lg text-[var(--faint)] hover:bg-white/[0.06] hover:text-[var(--ink)]"><X size={16} /></button></div>
            <div className="flex shrink-0 gap-1 px-3 pb-2">
              {(["providers", "preferences"] as const).map((value) => <button key={value} type="button" onClick={() => setTab(value)} className={cx("rounded-full px-3 py-1.5 text-[11.5px] transition-colors", tab === value ? "bg-white/[0.08] text-[var(--ink)]" : "text-[var(--faint)] hover:bg-white/[0.04] hover:text-[var(--muted)]")}>{value === "providers" ? "Providers" : "Preferences"}</button>)}
            </div>
            <div className="ex-scroll min-h-0 flex-1 overflow-y-auto p-4">
              {tab === "providers" ? (
                <div className="space-y-2">
                  <div className="rounded-2xl bg-white/[0.035] p-3"><div className="text-[10.5px] text-[var(--faint)]">Active connection</div><div className="mt-1 text-[15px] font-medium text-[var(--ink)]">{activeProvider}</div><div className="text-[11px] text-[var(--faint)]">{activeModel || "auto"}</div></div>
                  {loading ? <div className="space-y-2">{[0, 1, 2, 3].map((item) => <div key={item} className="h-24 animate-pulse rounded-2xl bg-white/[0.03]" />)}</div> : providers.filter((provider) => !provider.retired).map((provider) => <ProviderRow key={provider.id} provider={provider} active={provider.id === activeProvider} onConnect={connect} onDisconnect={disconnect} onActivate={activate} />)}
                </div>
              ) : (
                <SettingsPanel theme="dark" title="Workspace preferences" description="Small, local choices. The agent runtime stays under the server's control." sections={sections} initialValues={values} accent="#f4f4f5" onChange={setValues} onSave={async () => {}} />
              )}
            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}
