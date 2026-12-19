import { motion, useReducedMotion } from "motion/react";
import { Check, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Provider, ProviderModel } from "../lib/types";
import { api } from "../lib/api";
import { cx } from "./ui";

export function ModelPicker({
  providers,
  activeProvider,
  activeModel,
  onClose,
  onSelect,
}: {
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

  const filtered = useMemo(() => models.filter((model) => `${model.id} ${model.name || ""}`.toLowerCase().includes(query.toLowerCase())), [models, query]);
  const free = filtered.filter((model) => model.free);
  const paid = filtered.filter((model) => !model.free);

  const row = (model: ProviderModel) => {
    const active = model.id === activeModel;
    const detail = [model.context ? `${Math.round(model.context / 1000)}k context` : "", model.vision ? "vision" : "", model.tools === false ? "no tools" : ""].filter(Boolean).join(" · ");
    return (
      <button
        key={model.id}
        type="button"
        onClick={() => { void onSelect(provider, model.id); onClose(); }}
        className={cx("flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors", active ? "bg-white/[0.07]" : "hover:bg-white/[0.045]")}
      >
        <span className="min-w-0 flex-1">
          <span className={cx("block truncate text-[12.5px]", active ? "text-[var(--ink)]" : "text-[var(--muted)]")}>{model.name || model.id}</span>
          <span className="mt-0.5 block truncate text-[10.5px] text-[var(--faint)]">{model.id}{detail ? ` · ${detail}` : ""}</span>
        </span>
        {active ? <Check size={13} className="shrink-0 text-[var(--ink)]" /> : null}
      </button>
    );
  };

  return (
    <motion.div
      ref={ref}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.995 }}
      transition={{ duration: reduce ? 0.12 : 0.22, ease: [0.22, 1, 0.36, 1] }}
      role="dialog"
      aria-label="Choose a model"
      className="absolute bottom-full right-0 z-40 mb-2 w-[340px] overflow-hidden rounded-2xl bg-[#151518] shadow-[0_28px_70px_-20px_rgba(0,0,0,0.95)]"
    >
      <div className="flex items-center justify-between px-3 pt-3">
        <span className="text-[12px] font-medium text-[var(--ink)]">Model</span>
        <button type="button" onClick={onClose} aria-label="Close model picker" className="grid size-7 place-items-center rounded-lg text-[var(--faint)] hover:bg-white/[0.06] hover:text-[var(--ink)]"><X size={13} /></button>
      </div>

      <div className="ex-scroll mt-2 flex gap-1 overflow-x-auto px-3 pb-2">
        {providers.filter((item) => !item.retired).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setProvider(item.id)}
            className={cx("shrink-0 rounded-full px-2.5 py-1 text-[11px] transition-colors", provider === item.id ? "bg-white/[0.09] text-[var(--ink)]" : "text-[var(--faint)] hover:bg-white/[0.045] hover:text-[var(--muted)]")}
          >
            {item.name}
          </button>
        ))}
      </div>

      <div className="px-3 pb-2">
        <label className="relative block">
          <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--faint)]" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a model" className="h-8 w-full rounded-lg bg-white/[0.045] pl-8 pr-2.5 text-[11.5px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:bg-white/[0.065]" />
        </label>
      </div>

      <div className="ex-scroll max-h-[300px] overflow-y-auto px-2 pb-2">
        {loading ? <div className="space-y-1 p-1">{[0, 1, 2, 3].map((item) => <div key={item} className="h-9 animate-pulse rounded-lg bg-white/[0.035]" />)}</div> : error ? <p className="px-2 py-3 text-[11.5px] text-[#f87171]">{error}</p> : (
          <>
            {free.length ? <div className="px-2 pb-1 pt-1 text-[10px] font-medium text-[var(--faint)]">Free</div> : null}
            {free.map(row)}
            {paid.length ? <div className="px-2 pb-1 pt-2 text-[10px] font-medium text-[var(--faint)]">Paid</div> : null}
            {paid.map(row)}
            {!filtered.length ? <p className="px-2 py-3 text-[11.5px] text-[var(--faint)]">No models found.</p> : null}
          </>
        )}
      </div>
    </motion.div>
  );
}
