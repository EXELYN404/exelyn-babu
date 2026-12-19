import { motion, useReducedMotion } from "motion/react";
import { ArrowLeft, Check, Copy, Loader2, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { cx } from "./ui";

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
      <header className="flex h-12 shrink-0 items-center justify-between px-3 sm:px-5">
        <div className="flex items-center gap-2.5">
          <a href="/" aria-label="Back to workspace" className="grid size-8 place-items-center rounded-lg text-[var(--faint)] hover:bg-white/[0.055] hover:text-[var(--ink)]"><ArrowLeft size={15} /></a>
          <div><div className="text-[13px] font-medium text-[var(--ink)]">Shared trace</div><div className="text-[10.5px] text-[var(--faint)]">{id}</div></div>
        </div>
        <button type="button" onClick={() => void copy()} aria-label={copied ? "Copied" : "Copy events"} className="grid size-8 place-items-center rounded-lg text-[var(--faint)] hover:bg-white/[0.055] hover:text-[var(--ink)]">{copied ? <Check size={14} /> : <Copy size={14} />}</button>
      </header>

      <main className="ex-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-10 sm:px-6">
        <div className="mx-auto w-full max-w-[900px]">
          <div className="pt-4">
            <h1 className="text-[clamp(1.7rem,3.5vw,2.4rem)] font-medium leading-[1.04] tracking-[-0.05em] text-[var(--ink)]">A session, without the noise.</h1>
            <p className="mt-2 text-[13px] text-[var(--muted)]">Filter the recorded events and copy what matters.</p>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            {["all", "token", "tool", "error", "final"].map((value) => (
              <button key={value} type="button" onClick={() => setFilter(value)} className={cx("rounded-full px-3 py-1.5 text-[11.5px] transition-colors", filter === value ? "bg-white/[0.09] text-[var(--ink)]" : "text-[var(--faint)] hover:bg-white/[0.045] hover:text-[var(--muted)]")}>{value}</button>
            ))}
            <label className="relative ml-auto min-w-[180px] flex-1 sm:max-w-[260px]">
              <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--faint)]" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search events" className="h-8 w-full rounded-lg bg-white/[0.045] pl-8 pr-2 text-[11.5px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:bg-white/[0.065]" />
            </label>
          </div>

          <div className="mt-4 space-y-1.5">
            {loading ? <div className="space-y-2">{[0, 1, 2, 3, 4].map((item) => <div key={item} className="h-16 animate-pulse rounded-xl bg-white/[0.03]" />)}</div> : error ? <p className="py-8 text-center text-[12px] text-[#f87171]">{error}</p> : filtered.length ? filtered.map((event, index) => {
              const item = event as { type?: string; ts?: number };
              return <motion.details key={index} initial={reduce ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.018 }} className="group rounded-xl bg-white/[0.025] open:bg-white/[0.045]"><summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2.5"><span className="text-[10.5px] tabular-nums text-[var(--faint)]">{item.ts ? new Date(item.ts).toLocaleTimeString() : "—"}</span><span className={cx("text-[11.5px]", String(item.type || "").includes("error") ? "text-[#f87171]" : "text-[var(--muted)]")}>{String(item.type || "event")}</span><span className="ml-auto text-[10.5px] text-[var(--faint)] group-open:hidden">Open</span><span className="ml-auto hidden text-[10.5px] text-[var(--faint)] group-open:inline">Close</span></summary><pre className="ex-scroll max-h-[320px] overflow-auto px-3 pb-3 font-mono text-[10px] leading-relaxed text-[var(--muted)]">{JSON.stringify(event, null, 2)}</pre></motion.details>;
            }) : <p className="py-8 text-center text-[12px] text-[var(--faint)]">No matching events.</p>}
          </div>
        </div>
      </main>
    </div>
  );
}
