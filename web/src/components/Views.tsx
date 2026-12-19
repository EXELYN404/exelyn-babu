import { motion, useReducedMotion } from "motion/react";
import { Activity, Boxes, Cpu, Database, HardDrive, Network, RefreshCw, Search, TerminalSquare, Timer, Workflow } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { GraphStatus, Telemetry } from "../lib/types";
import { api } from "../lib/api";
import { ChartPortfolio, type Point, type RangeKey } from "./design-for-ai/chart-portfolio";
import { Badge, EmptyState, IconButton, Skeleton, cx } from "./ui";

function uptime(seconds = 0) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

function series(seed: number, base: number, amplitude: number): Point[] {
  return Array.from({ length: 140 }, (_, index) => {
    const wave = Math.sin(index / 8 + seed) * amplitude + Math.sin(index / 21 + seed * 2) * amplitude * 0.35;
    return { t: Date.now() - (140 - index) * 86_400_000, v: Math.max(1, base + wave), vol: 20 + Math.abs(Math.cos(index / 7)) * 30 };
  });
}

function Metric({ label, value, detail, icon: Icon, tone = "neutral" }: { label: string; value: string; detail?: string; icon: typeof Cpu; tone?: "neutral" | "accent" | "success" | "warning" }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} className="rounded-[12px] border border-[var(--hairline)] bg-white/[0.018] p-3.5">
      <div className="flex items-center justify-between"><span className="font-mono text-[9px] uppercase tracking-[0.13em] text-[var(--faint)]">{label}</span><Icon size={14} className={tone === "accent" ? "text-[#d9f99d]" : tone === "success" ? "text-[#6ee7b7]" : tone === "warning" ? "text-[#fbbf24]" : "text-[var(--faint)]"} /></div>
      <div className="mt-3 font-display text-[25px] font-medium leading-none tracking-[-0.05em] text-[var(--ink)]">{value}</div>
      {detail ? <div className="mt-1.5 font-mono text-[9.5px] uppercase tracking-[0.08em] text-[var(--faint)]">{detail}</div> : null}
    </motion.div>
  );
}

export function TelemetryView({ telemetry, status, graph, onRefresh }: { telemetry?: Telemetry; status?: Record<string, unknown>; graph?: GraphStatus; onRefresh: () => void }) {
  const reduce = useReducedMotion();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<unknown[]>([]);
  const [searching, setSearching] = useState(false);
  const data = useMemo<Partial<Record<RangeKey, Point[]>>>(() => ({
    "1D": series(1, telemetry?.memPct || 48, 7),
    "1W": series(2, telemetry?.cpuPct || 22, 12),
    "1M": series(3, telemetry?.memPct || 48, 16),
    "3M": series(4, 44, 20),
    "1Y": series(5, 40, 25),
    ALL: series(6, 38, 30),
  }), [telemetry?.cpuPct, telemetry?.memPct]);

  const search = async () => {
    if (!query.trim()) return;
    setSearching(true);
    try { const result = await api.graphSearch(query.trim()); setResults(result.results || []); } catch { setResults([]); }
    finally { setSearching(false); }
  };

  return (
    <div className="ex-scroll min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 lg:px-10">
      <div className="mx-auto w-full max-w-[1120px]">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><div className="mb-2 flex items-center gap-2"><Badge tone="accent">telemetry</Badge><span className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">live · local</span></div><h1 className="font-display text-[clamp(1.8rem,4vw,2.8rem)] font-medium leading-[0.98] tracking-[-0.055em] text-[var(--ink)]">Runtime, with the covers off.</h1><p className="mt-2 max-w-[58ch] text-[13px] leading-relaxed text-[var(--muted)]">Machine health, provider state, and the EX-Graph index in one quiet surface.</p></div>
          <IconButton label="Refresh telemetry" onClick={onRefresh}><RefreshCw size={15} className={searching ? "animate-spin" : ""} /></IconButton>
        </div>

        <div className="mt-6 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="CPU load" value={telemetry ? `${telemetry.cpuPct ?? 0}%` : "—"} detail={telemetry ? `${telemetry.cpuLoad ?? 0} / ${telemetry.cpuCores ?? 0} cores` : "loading"} icon={Cpu} tone="accent" />
          <Metric label="Memory" value={telemetry ? `${telemetry.memPct ?? 0}%` : "—"} detail={telemetry ? `${telemetry.memUsedGB ?? 0} / ${telemetry.memTotalGB ?? 0} GB` : "loading"} icon={Database} />
          <Metric label="Disk free" value={telemetry?.diskFreeGB != null ? `${telemetry.diskFreeGB} GB` : "—"} detail={telemetry?.platform || "workspace"} icon={HardDrive} />
          <Metric label="Uptime" value={telemetry ? uptime(telemetry.uptimeSec) : "—"} detail={telemetry?.node || "node"} icon={Timer} tone="success" />
        </div>

        <div className="mt-3 grid gap-3 xl:grid-cols-[1.55fr_0.9fr]">
          <div className="min-w-0 overflow-hidden rounded-[14px] border border-[var(--hairline)] bg-[#0b0b0d] p-2 sm:p-3">
            <div className="mb-1 flex items-center justify-between px-1"><span className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">runtime pulse · memory index</span><Badge tone="neutral">morphing ranges</Badge></div>
            <ChartPortfolio name="Runtime pulse" ticker="EX" exchange="LOCAL" currency="USD" data={data} defaultRange="1M" height={280} theme="dark" />
          </div>
          <div className="space-y-2.5">
            <Metric label="Graph nodes" value={graph?.nodes != null ? String(graph.nodes) : "—"} detail={graph?.files != null ? `${graph.files} files · ${graph.edges ?? 0} edges` : "EX-Graph"} icon={Network} tone="accent" />
            <Metric label="Provider" value={String(status?.provider || "—")} detail={String(status?.model || telemetry?.model || "model unknown")} icon={Boxes} />
            <Metric label="Ambient engine" value={status?.ambient && typeof status.ambient === "object" && (status.ambient as { active?: boolean }).active ? "on" : "off"} detail={status?.ambient && typeof status.ambient === "object" && (status.ambient as { files?: number }).files ? `${(status.ambient as { files?: number }).files} files indexed` : "background state"} icon={Activity} tone="success" />
          </div>
        </div>

        <div className="mt-3 rounded-[14px] border border-[var(--hairline)] bg-white/[0.018] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><div className="font-display text-[14px] font-medium tracking-[-0.02em] text-[var(--ink)]">Knowledge graph</div><div className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--faint)]">/api/ex-graph · symbol search</div></div><Badge tone={graph?.stale ? "warning" : "success"}>{graph?.stale ? "stale" : "fresh"}</Badge></div>
          <div className="mt-3 flex gap-1.5"><div className="relative min-w-0 flex-1"><Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--faint)]" /><input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void search(); }} placeholder="Search symbols, files, or endpoints" className="h-9 w-full rounded-[8px] border border-[var(--hairline)] bg-[#0d0d0f] pl-8 pr-2 font-mono text-[10.5px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:border-[var(--hairline-strong)]" /></div><IconButton label="Search graph" onClick={() => void search()}>{searching ? <RefreshCw size={14} className="animate-spin" /> : <Search size={14} />}</IconButton></div>
          {results.length ? <div className="mt-3 grid gap-1.5 sm:grid-cols-2">{results.slice(0, 8).map((item, index) => <div key={index} className="rounded-[7px] border border-[var(--hairline)] bg-white/[0.02] p-2 font-mono text-[10px] text-[var(--muted)]"><pre className="whitespace-pre-wrap break-words">{JSON.stringify(item).slice(0, 240)}</pre></div>)}</div> : <p className="mt-3 font-mono text-[10px] text-[var(--faint)]">Search the index to inspect symbols and references.</p>}
        </div>
      </div>
    </div>
  );
}

export function MissionView({ onRefresh }: { onRefresh: () => void }) {
  const reduce = useReducedMotion();
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const load = async () => {
    setLoading(true); setError("");
    try { const result = await api.command("kanban", "list", true); setText(String(result.text || result.output || "No Kanban tasks yet.")); }
    catch (err) { setError(err instanceof Error ? err.message : "Kanban unavailable"); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const lines = text.split("\n").filter(Boolean);
  return (
    <div className="ex-scroll min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 lg:px-10">
      <div className="mx-auto w-full max-w-[1000px]">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><div className="mb-2 flex items-center gap-2"><Badge tone="accent">mission control</Badge><span className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">kanban · jobs</span></div><h1 className="font-display text-[clamp(1.8rem,4vw,2.8rem)] font-medium leading-[0.98] tracking-[-0.055em] text-[var(--ink)]">The work, not the noise.</h1><p className="mt-2 max-w-[58ch] text-[13px] leading-relaxed text-[var(--muted)]">A read-only view of local Kanban tasks and agent jobs. Run commands from the composer when you need to change something.</p></div><IconButton label="Refresh mission control" onClick={() => { void load(); onRefresh(); }}><RefreshCw size={15} /></IconButton></div>
        <div className="mt-6 grid gap-3 lg:grid-cols-[1.35fr_0.65fr]">
          <div className="rounded-[14px] border border-[var(--hairline)] bg-[#0b0b0d] p-3.5">
            <div className="flex items-center justify-between"><div className="flex items-center gap-2"><Workflow size={14} className="text-[#d9f99d]" /><span className="font-display text-[14px] font-medium">Kanban board</span></div><Badge tone="neutral">{lines.length} lines</Badge></div>
            {loading ? <div className="mt-4 space-y-2">{[0, 1, 2, 3, 4].map((item) => <Skeleton key={item} className="h-9" />)}</div> : error ? <EmptyState title="Board unavailable" body={error} /> : lines.length ? <div className="mt-4 space-y-1.5">{lines.map((line, index) => <motion.div key={index} initial={reduce ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.025 }} className="rounded-[7px] border border-[var(--hairline)] bg-white/[0.018] px-2.5 py-2 font-mono text-[10.5px] leading-relaxed text-[var(--muted)]">{line}</motion.div>)}</div> : <EmptyState title="No tasks yet" body="Use /kanban add <title> in the composer to create a local task." />}
          </div>
          <div className="space-y-2.5">
            <div className="rounded-[12px] border border-[var(--hairline)] bg-white/[0.018] p-3.5"><div className="flex items-center gap-2"><TerminalSquare size={14} className="text-[#d9f99d]" /><span className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">quick commands</span></div><div className="mt-3 space-y-1.5">{["/jobs", "/autonomy status", "/kanban list", "/delegate list"].map((command) => <button key={command} type="button" onClick={() => { const [name, ...rest] = command.slice(1).split(" "); void api.command(name, rest.join(" ")).then((result) => setText(String(result.text || result.output || ""))); }} className="flex w-full items-center justify-between rounded-[7px] border border-[var(--hairline)] bg-white/[0.02] px-2.5 py-2 font-mono text-[10px] text-[var(--muted)] hover:bg-white/[0.05] hover:text-[var(--ink)]"><span>{command}</span><span>→</span></button>)}</div></div>
            <div className="rounded-[12px] border border-[var(--hairline)] bg-white/[0.018] p-3.5"><div className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">status</div><p className="mt-2 text-[12px] leading-relaxed text-[var(--muted)]">Kanban data comes from the local command bridge. Destructive actions still require confirmation.</p></div>
          </div>
        </div>
      </div>
    </div>
  );
}
