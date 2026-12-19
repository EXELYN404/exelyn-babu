import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Bot, ChevronDown, Command, Menu, PanelRight, Settings2, Sparkles, Wifi, WifiOff, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AppView, Provider, ProviderModel } from "../lib/types";
import { api } from "../lib/api";
import { Badge, IconButton, Skeleton, cx } from "./ui";

const VIEW_LABEL: Record<AppView, string> = { chat: "Chat", crew: "Crew", mission: "Mission control", telemetry: "Telemetry" };

function ModelRow({ model, active, onSelect }: { model: ProviderModel; active: boolean; onSelect: () => void }) {
  const badges = [
    model.free ? "free" : "paid",
    model.tools === false ? "no tools" : "tools",
    model.vision ? "vision" : "",
    model.context ? `${Math.round(model.context / 1000)}k ctx` : "",
  ].filter(Boolean);
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cx("group flex w-full items-center justify-between gap-3 rounded-[8px] px-2.5 py-2 text-left transition-colors", active ? "bg-white/[0.07]" : "hover:bg-white/[0.04]")}
    >
      <span className="min-w-0">
        <span className={cx("block truncate font-mono text-[11.5px]", active ? "text-[var(--ink)]" : "text-[var(--muted)] group-hover:text-[var(--ink)]")}>{model.id}</span>
        <span className="mt-1 flex flex-wrap gap-1">
          {badges.map((badge) => <Badge key={badge} tone={badge === "free" ? "success" : badge === "paid" ? "warning" : "neutral"}>{badge}</Badge>)}
        </span>
      </span>
      {active ? <span className="size-1.5 shrink-0 rounded-full bg-[#d9f99d]" /> : null}
    </button>
  );
}

function ModelPicker({ providers, activeProvider, activeModel, onClose, onSelect }: {
  providers: Provider[];
  activeProvider: string;
  activeModel: string;
  onClose: () => void;
  onSelect: (provider: string, model: string) => Promise<void> | void;
}) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [provider, setProvider] = useState(activeProvider || providers[0]?.id || "nvidia");
  const [models, setModels] = useState<ProviderModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    api.models(provider)
      .then((data) => { if (alive) setModels(data.models || []); })
      .catch((err: Error) => { if (alive) setError(err.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [provider]);

  useEffect(() => {
    const onDown = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) onClose(); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [onClose]);

  const filtered = useMemo(() => models.filter((model) => `${model.id} ${model.name || ""} ${model.provider || ""}`.toLowerCase().includes(query.toLowerCase())), [models, query]);
  const free = filtered.filter((model) => model.free);
  const paid = filtered.filter((model) => !model.free);

  return (
    <motion.div
      ref={ref}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.985, filter: "blur(5px)" }}
      animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.99, filter: "blur(3px)" }}
      transition={{ duration: reduce ? 0.12 : 0.26, ease: [0.22, 1, 0.36, 1] }}
      className="absolute left-3 right-3 top-[62px] z-30 overflow-hidden rounded-[14px] border border-[var(--hairline-strong)] bg-[#111114] shadow-[0_32px_80px_-24px_rgba(0,0,0,0.95)] sm:left-[210px] sm:right-auto sm:w-[420px]"
      role="dialog"
      aria-label="Model and provider picker"
    >
      <div className="flex items-center justify-between border-b border-[var(--hairline)] px-4 py-3">
        <div>
          <div className="font-display text-[14px] font-medium tracking-[-0.02em] text-[var(--ink)]">Model & provider</div>
          <div className="mt-0.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-[var(--faint)]">live catalog · free first</div>
        </div>
        <IconButton label="Close model picker" onClick={onClose}><X size={15} /></IconButton>
      </div>
      <div className="grid grid-cols-[150px_minmax(0,1fr)] border-b border-[var(--hairline)]">
        <div className="max-h-[220px] overflow-y-auto border-r border-[var(--hairline)] p-2">
          {providers.filter((item) => !item.retired).map((item) => (
            <button key={item.id} type="button" onClick={() => setProvider(item.id)} className={cx("flex w-full items-center justify-between rounded-[7px] px-2.5 py-2 text-left text-[12px]", provider === item.id ? "bg-white/[0.07] text-[var(--ink)]" : "text-[var(--muted)] hover:bg-white/[0.04]")}>
              <span className="truncate">{item.name}</span>
              <span className={cx("size-1.5 rounded-full", item.hasKey || item.set || item.local ? "bg-[#6ee7b7]" : "bg-[var(--faint)]")} />
            </button>
          ))}
        </div>
        <div className="p-2">
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter models" className="mb-2 h-8 w-full rounded-[7px] border border-[var(--hairline)] bg-white/[0.03] px-2.5 font-mono text-[11px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:border-[var(--hairline-strong)]" />
          <div className="ex-scroll max-h-[300px] overflow-y-auto">
            {loading ? <div className="space-y-2 p-1">{[0, 1, 2, 3, 4].map((item) => <Skeleton key={item} className="h-10" />)}</div> : error ? <p className="p-2 text-[12px] leading-relaxed text-[#f87171]">{error}</p> : (
              <>
                {free.length ? <div className="mb-1 px-2 pt-1 font-mono text-[9px] uppercase tracking-[0.14em] text-[#6ee7b7]">Free models</div> : null}
                {free.map((model) => <ModelRow key={model.id} model={model} active={model.id === activeModel} onSelect={() => { void onSelect(provider, model.id); onClose(); }} />)}
                {paid.length ? <div className="mb-1 mt-3 px-2 pt-1 font-mono text-[9px] uppercase tracking-[0.14em] text-[#fbbf24]">Paid models</div> : null}
                {paid.map((model) => <ModelRow key={model.id} model={model} active={model.id === activeModel} onSelect={() => { void onSelect(provider, model.id); onClose(); }} />)}
                {!filtered.length ? <p className="p-2 text-[12px] text-[var(--faint)]">No models returned.</p> : null}
              </>
            )}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 px-4 py-2.5 font-mono text-[9.5px] uppercase tracking-[0.1em] text-[var(--faint)]"><Sparkles size={11} /> selection updates the active provider and model</div>
    </motion.div>
  );
}

export function TopBar({
  view, online, provider, model, providers, sidebarOpen, inspectorOpen, onMenu, onInspector, onSettings, onPalette, onSelectModel,
}: {
  view: AppView;
  online: boolean;
  provider: string;
  model: string;
  providers: Provider[];
  sidebarOpen: boolean;
  inspectorOpen: boolean;
  onMenu: () => void;
  onInspector: () => void;
  onSettings: () => void;
  onPalette: () => void;
  onSelectModel: (provider: string, model: string) => Promise<void> | void;
}) {
  const [picker, setPicker] = useState(false);
  const reduce = useReducedMotion();
  return (
    <header className="relative z-20 flex h-[62px] shrink-0 items-center justify-between gap-3 border-b border-[var(--hairline)] bg-[#0b0b0d]/90 px-3 backdrop-blur-xl sm:px-5">
      <div className="flex min-w-0 items-center gap-2">
        <IconButton label="Toggle sidebar" onClick={onMenu} className="lg:hidden"><Menu size={17} /></IconButton>
        <div className="hidden items-center gap-2 lg:flex">
          <button type="button" onClick={onMenu} className="grid size-8 place-items-center rounded-[8px] text-[var(--faint)] hover:bg-white/[0.04] hover:text-[var(--ink)]" aria-label="Toggle sidebar"><PanelRight size={15} className="rotate-180" /></button>
          <span className="h-4 w-px bg-[var(--hairline)]" />
        </div>
        <Badge tone="accent" className="gap-1.5"><span className="size-1.5 rounded-full bg-[#d9f99d]" />{VIEW_LABEL[view]}</Badge>
        <span className="hidden font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--faint)] sm:inline">agent workspace</span>
      </div>

      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={() => setPicker((value) => !value)}
          className="flex min-w-0 max-w-[190px] items-center gap-2 rounded-[9px] border border-[var(--hairline)] bg-white/[0.035] px-2.5 py-1.5 text-left transition-colors hover:border-[var(--hairline-strong)] hover:bg-white/[0.055] sm:max-w-[280px]"
          aria-haspopup="dialog"
          aria-expanded={picker}
        >
          <Bot size={14} className="shrink-0 text-[#d9f99d]" />
          <span className="min-w-0">
            <span className="block truncate font-mono text-[10px] uppercase tracking-[0.08em] text-[var(--faint)]">{provider}</span>
            <span className="block truncate text-[11.5px] font-medium text-[var(--ink)]">{model || "auto"}</span>
          </span>
          <ChevronDown size={13} className={cx("shrink-0 text-[var(--faint)] transition-transform", picker && "rotate-180")} />
        </button>
        <div className="hidden items-center gap-1.5 rounded-[9px] border border-[var(--hairline)] px-2.5 py-1.5 sm:flex">
          {online ? <Wifi size={13} className="text-[#6ee7b7]" /> : <WifiOff size={13} className="text-[var(--faint)]" />}
          <span className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-[var(--muted)]">{online ? "online" : "offline"}</span>
        </div>
        <IconButton label="Command palette" onClick={onPalette} className="hidden sm:grid"><Command size={16} /></IconButton>
        <IconButton label={inspectorOpen ? "Close inspector" : "Open inspector"} onClick={onInspector} active={inspectorOpen}><PanelRight size={16} /></IconButton>
        <IconButton label="Settings" onClick={onSettings}><Settings2 size={16} /></IconButton>
      </div>

      <AnimatePresence>{picker ? <ModelPicker providers={providers} activeProvider={provider} activeModel={model} onClose={() => setPicker(false)} onSelect={onSelectModel} /> : null}</AnimatePresence>
      <motion.div initial={false} animate={{ opacity: picker ? 1 : 0 }} className="pointer-events-none absolute inset-x-0 top-full h-px bg-[#d9f99d]/20" aria-hidden="true" />
    </header>
  );
}
