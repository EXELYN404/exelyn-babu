import { motion, useReducedMotion } from "motion/react";
import { Cpu, Database, HardDrive, RefreshCw, Search, TerminalSquare, Timer, Workflow } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { GraphStatus, Telemetry } from "../lib/types";
import { api } from "../lib/api";
import { ChartChannelBreakdown, type BreakdownPeriod } from "./design-for-ai/chart-channel-breakdown";
import { BulletTargets, type BulletPeriod } from "./design-for-ai/chart-bullet-targets";
import { cx } from "./ui";

function uptime(seconds = 0) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

function Metric({ label, value, detail, icon: Icon, tone = "neutral" }: { label: string; value: string; detail?: string; icon: typeof Cpu; tone?: "neutral" | "accent" | "success" | "warning" }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
      <div className="flex items-center gap-2 text-[11.5px] text-[var(--faint)]"><Icon size={13} className={tone === "accent" ? "text-[var(--ink)]" : tone === "success" ? "text-[var(--success)]" : tone === "warning" ? "text-[#fbbf24]" : ""} />{label}</div>
      <div className="mt-2 text-[28px] font-medium leading-none tracking-[-0.05em] text-[var(--ink)]">{value}</div>
      {detail ? <div className="mt-1.5 text-[11.5px] text-[var(--faint)]">{detail}</div> : null}
    </motion.div>
  );
}

export function TelemetryView({ telemetry, status, graph, onRefresh }: { telemetry?: Telemetry; status?: Record<string, unknown>; graph?: GraphStatus; onRefresh: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<unknown[]>([]);
  const [searching, setSearching] = useState(false);
  const health = useMemo<BulletPeriod[]>(() => {
    const cpu = telemetry?.cpuPct ?? 0;
    const mem = telemetry?.memPct ?? 0;
    const disk = telemetry?.diskFreeGB ?? 0;
    return [
      { id: "now", label: "Now", metrics: [
        { id: "cpu", label: "CPU load", actual: cpu, target: 80, ceiling: 100, unit: "%" },
        { id: "memory", label: "Memory", actual: mem, target: 80, ceiling: 100, unit: "%" },
        { id: "disk", label: "Disk free", actual: disk, target: 20, ceiling: 50, unit: "GB" },
      ] },
      { id: "headroom", label: "Headroom", metrics: [
        { id: "cpu", label: "CPU headroom", actual: Math.max(0, 100 - cpu), target: 20, ceiling: 100, unit: "%" },
        { id: "memory", label: "Memory headroom", actual: Math.max(0, 100 - mem), target: 20, ceiling: 100, unit: "%" },
        { id: "disk", label: "Disk free", actual: disk, target: 20, ceiling: 50, unit: "GB" },
      ] },
    ];
  }, [telemetry]);

  const breakdown = useMemo<BreakdownPeriod[]>(() => {
    const files = graph?.files ?? 0;
    const nodes = graph?.nodes ?? 0;
    const edges = graph?.edges ?? 0;
    return [
      { key: "graph", label: "Graph", caption: "Files, symbols and references in the local index", channels: [
        { name: "Edges", value: edges },
        { name: "Nodes", value: nodes },
        { name: "Files", value: files },
      ] },
    ];
  }, [graph]);

  const search = async () => {
    if (!query.trim()) return;
    setSearching(true);
    try { const result = await api.graphSearch(query.trim()); setResults(result.results || []); } catch { setResults([]); }
    finally { setSearching(false); }
  };

  return (
    <div className="ex-scroll min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 lg:px-10">
      <div className="mx-auto w-full max-w-[1080px]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[clamp(1.8rem,4vw,2.6rem)] font-medium leading-[1.02] tracking-[-0.055em] text-[var(--ink)]">Runtime</h1>
            <p className="mt-2 max-w-[52ch] text-[13px] leading-relaxed text-[var(--muted)]">Machine health, provider state, and the local graph in one quiet surface.</p>
          </div>
          <button type="button" aria-label="Refresh telemetry" onClick={onRefresh} className="grid size-9 place-items-center rounded-xl text-[var(--faint)] transition-colors hover:bg-white/[0.055] hover:text-[var(--ink)]"><RefreshCw size={15} className={searching ? "animate-spin" : ""} /></button>
        </div>

        <div className="mt-9 grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-4">
          <Metric label="CPU load" value={telemetry ? `${telemetry.cpuPct ?? 0}%` : "—"} detail={telemetry ? `${telemetry.cpuLoad ?? 0} / ${telemetry.cpuCores ?? 0} cores` : "loading"} icon={Cpu} tone="accent" />
          <Metric label="Memory" value={telemetry ? `${telemetry.memPct ?? 0}%` : "—"} detail={telemetry ? `${telemetry.memUsedGB ?? 0} / ${telemetry.memTotalGB ?? 0} GB` : "loading"} icon={Database} />
          <Metric label="Disk free" value={telemetry?.diskFreeGB != null ? `${telemetry.diskFreeGB} GB` : "—"} detail={telemetry?.platform || "workspace"} icon={HardDrive} />
          <Metric label="Uptime" value={telemetry ? uptime(telemetry.uptimeSec) : "—"} detail={telemetry?.node || "node"} icon={Timer} tone="success" />
        </div>

        <div className="mt-10 grid gap-8 xl:grid-cols-[1.2fr_0.8fr]">
          <section className="min-w-0">
            <h2 className="mb-3 text-[13px] font-medium text-[var(--ink)]">Against targets</h2>
            <div className="rounded-2xl bg-[#0d0d10] p-5">
              <BulletTargets title="Machine headroom" periods={health} defaultPeriod="now" theme="dark" />
            </div>
          </section>
          <section className="min-w-0">
            <h2 className="mb-3 text-[13px] font-medium text-[var(--ink)]">Graph composition</h2>
            <div className="rounded-2xl bg-[#0d0d10] p-3">
              <ChartChannelBreakdown title="Index size" periods={breakdown} defaultPeriod="graph" format="number" accent="#f4f4f5" theme="dark" />
            </div>
          </section>
        </div>

        <section className="mt-10">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-[13px] font-medium text-[var(--ink)]">Knowledge graph</h2>
              <p className="mt-1 text-[11.5px] text-[var(--faint)]">{graph?.files != null ? `${graph.files} files · ${graph.edges ?? 0} edges` : "Local symbol index"}</p>
            </div>
            <span className={cx("text-[11px]", graph?.stale ? "text-[#fbbf24]" : "text-[var(--success)]")}>{graph?.stale ? "Stale" : "Fresh"}</span>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <label className="relative min-w-0 flex-1">
              <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--faint)]" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void search(); }} placeholder="Search symbols, files, or endpoints" className="h-9 w-full rounded-xl bg-white/[0.045] pl-9 pr-3 text-[12px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:bg-white/[0.065]" />
            </label>
            <button type="button" aria-label="Search graph" onClick={() => void search()} className="grid size-9 place-items-center rounded-xl bg-white/[0.045] text-[var(--faint)] hover:bg-white/[0.075] hover:text-[var(--ink)]">{searching ? <RefreshCw size={14} className="animate-spin" /> : <Search size={14} />}</button>
          </div>
          {results.length ? <div className="mt-4 grid gap-1.5 sm:grid-cols-2">{results.slice(0, 8).map((item, index) => <div key={index} className="rounded-xl bg-white/[0.03] p-3 font-mono text-[10px] text-[var(--muted)]"><pre className="whitespace-pre-wrap break-words">{JSON.stringify(item).slice(0, 240)}</pre></div>)}</div> : <p className="mt-3 text-[11.5px] text-[var(--faint)]">Search the index to inspect symbols and references.</p>}
        </section>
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
    try { const result = await api.command("kanban", "list", true); setText(String(result.text || result.output || "No tasks yet.")); }
    catch (err) { setError(err instanceof Error ? err.message : "Kanban unavailable"); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const lines = text.split("\n").filter(Boolean);
  return (
    <div className="ex-scroll min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 lg:px-10">
      <div className="mx-auto w-full max-w-[1000px]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[clamp(1.8rem,4vw,2.6rem)] font-medium leading-[1.02] tracking-[-0.055em] text-[var(--ink)]">Mission Control</h1>
            <p className="mt-2 max-w-[52ch] text-[13px] leading-relaxed text-[var(--muted)]">Local tasks and agent jobs. Changes still run through the composer.</p>
          </div>
          <button type="button" aria-label="Refresh mission control" onClick={() => { void load(); onRefresh(); }} className="grid size-9 place-items-center rounded-xl text-[var(--faint)] hover:bg-white/[0.055] hover:text-[var(--ink)]"><RefreshCw size={15} /></button>
        </div>

        <div className="mt-9 grid gap-8 lg:grid-cols-[1.4fr_0.6fr]">
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-[13px] font-medium text-[var(--ink)]"><Workflow size={14} /> Board</h2>
            <div className="rounded-2xl bg-[#0d0d10] p-3">
              {loading ? <div className="space-y-1.5">{[0, 1, 2, 3, 4].map((item) => <div key={item} className="h-9 animate-pulse rounded-xl bg-white/[0.035]" />)}</div> : error ? <p className="px-2 py-4 text-[12px] text-[#f87171]">{error}</p> : lines.length ? <div className="space-y-1">{lines.map((line, index) => <motion.div key={index} initial={reduce ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.025 }} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-[12.5px] text-[var(--muted)] hover:bg-white/[0.035]"><span className="size-1.5 shrink-0 rounded-full bg-[var(--faint)]" />{line}</motion.div>)}</div> : <p className="px-2 py-4 text-[12px] text-[var(--faint)]">No tasks yet. Use /kanban add in the composer.</p>}
            </div>
          </section>

          <section>
            <h2 className="mb-3 flex items-center gap-2 text-[13px] font-medium text-[var(--ink)]"><TerminalSquare size={14} /> Shortcuts</h2>
            <div className="space-y-1">
              {["/jobs", "/autonomy status", "/kanban list", "/delegate list"].map((command) => (
                <button key={command} type="button" onClick={() => { const [name, ...rest] = command.slice(1).split(" "); void api.command(name, rest.join(" ")).then((result) => setText(String(result.text || result.output || ""))); }} className="flex h-9 w-full items-center justify-between rounded-xl bg-white/[0.03] px-3 text-[11.5px] text-[var(--muted)] transition-colors hover:bg-white/[0.06] hover:text-[var(--ink)]"><span>{command}</span><span className="text-[var(--faint)]">→</span></button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
