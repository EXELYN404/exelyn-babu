import { motion, useReducedMotion } from "motion/react";
import { ArrowLeft, Check, Copy, Filter, Loader2, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { Badge, EmptyState, IconButton, SectionLabel, Skeleton, cx } from "./ui";

export function ShareView({ id }: { id: string }) {
  const reduce = useReducedMotion();
  const [events, setEvents] = useState<unknown[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.share(id).then((data) => { if (alive) setEvents(data.events || []); }).catch((err: Error) => { if (alive) setError(err.message); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [id]);

  const filtered = useMemo(() => events.filter((event) => {
    const item = event as { type?: string; ts?: number };
    const matchesFilter = filter === "all" || String(item.type || "").toLowerCase().includes(filter);
    const matchesQuery = !query || JSON.stringify(event).toLowerCase().includes(query.toLowerCase());
    return matchesFilter && matchesQuery;
  }), [events, filter, query]);

  const copy = async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(filtered, null, 2)); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch {}
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--canvas)]">
      <header className="flex h-[64px] shrink-0 items-center justify-between border-b border-[var(--hairline)] px-4 sm:px-8">
        <div className="flex items-center gap-3"><a href="/" className="grid size-8 place-items-center rounded-[8px] border border-[var(--hairline)] text-[var(--muted)] hover:bg-white/[0.05] hover:text-[var(--ink)]" aria-label="Back to workspace"><ArrowLeft size={15} /></a><div><div className="font-display text-[14px] font-medium tracking-[-0.03em]">Shared trace</div><div className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">{id}</div></div></div>
        <div className="flex items-center gap-2"><Badge tone="success"><ShieldCheck size={10} /> read-only</Badge><IconButton label={copied ? "Copied" : "Copy filtered events"} onClick={() => void copy()}>{copied ? <Check size={14} /> : <Copy size={14} />}</IconButton></div>
      </header>
      <main className="ex-scroll min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto w-full max-w-[980px]">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3"><div><div className="mb-2 flex items-center gap-2"><Badge tone="accent">trace</Badge><span className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">read-only viewer</span></div><h1 className="font-display text-[clamp(1.8rem,4vw,2.8rem)] font-medium leading-[0.98] tracking-[-0.055em]">A session, without the noise.</h1><p className="mt-2 max-w-[55ch] text-[13px] leading-relaxed text-[var(--muted)]">Filter the recorded events, search the payload, and copy what matters.</p></div><span className="font-mono text-[10px] text-[var(--faint)]">{filtered.length} / {events.length} events</span></div>
          <div className="flex flex-wrap items-center gap-2 rounded-[11px] border border-[var(--hairline)] bg-white/[0.018] p-2">
            <div className="flex items-center gap-1"><Filter size={13} className="ml-1 text-[var(--faint)]" />{["all", "token", "tool", "error", "final"].map((value) => <button key={value} type="button" onClick={() => setFilter(value)} className={cx("rounded-[6px] px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em]", filter === value ? "bg-white/[0.08] text-[var(--ink)]" : "text-[var(--faint)] hover:text-[var(--ink)]")}>{value}</button>)}</div>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search events" className="ml-auto h-7 min-w-[160px] flex-1 rounded-[6px] border border-[var(--hairline)] bg-[#0d0d0f] px-2 font-mono text-[10px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:border-[var(--hairline-strong)] sm:max-w-[260px]" />
          </div>
          <div className="mt-3 space-y-2">
            {loading ? <div className="space-y-2">{[0, 1, 2, 3, 4].map((item) => <Skeleton key={item} className="h-20" />)}</div> : error ? <EmptyState title="Trace unavailable" body={error} /> : filtered.length ? filtered.map((event, index) => {
              const item = event as { type?: string; ts?: number };
              return <motion.details key={index} initial={reduce ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.018 }} className="group rounded-[9px] border border-[var(--hairline)] bg-[#0d0d0f] open:bg-white/[0.025]"><summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5"><span className="font-mono text-[9px] tabular-nums text-[var(--faint)]">{item.ts ? new Date(item.ts).toLocaleTimeString() : "—"}</span><Badge tone={String(item.type || "").includes("error") ? "danger" : String(item.type || "").includes("tool") ? "accent" : "neutral"}>{String(item.type || "event")}</Badge><span className="ml-auto font-mono text-[9px] text-[var(--faint)] group-open:hidden">open</span><span className="ml-auto hidden font-mono text-[9px] text-[var(--faint)] group-open:inline">close</span></summary><pre className="ex-scroll max-h-[320px] overflow-auto border-t border-[var(--hairline)] p-3 font-mono text-[10px] leading-relaxed text-[var(--muted)]">{JSON.stringify(event, null, 2)}</pre></motion.details>;
            }) : <EmptyState title="No matching events" body="Try a different filter or search term." />}
          </div>
        </div>
      </main>
    </div>
  );
}
