import { Activity, Cpu, Database, HardDrive, RefreshCw, Search, Timer, Workflow } from "lucide-react";
import { useMemo, useState } from "react";
import type { GraphStatus, Telemetry } from "../lib/types";
import { api } from "../lib/api";
import { uptime } from "../lib/format";
import { Avatar } from "../affectui/avatar";
import { Badge } from "../affectui/badge";
import { Button } from "../affectui/button";
import { Card, CardContent, CardHeader } from "../affectui/card";
import { ChangeSummary } from "../affectui/change-summary";
import { EmptyState } from "../affectui/empty-state";
import { IconButton } from "../affectui/icon-button";
import { NumberTicker } from "../affectui/number-ticker";
import { ProgressTracker } from "../affectui/progress-tracker";
import { TextField } from "../affectui/text-field";
import { TextReveal } from "../affectui/text-reveal";

function Metric({ label, icon, value, suffix, detail }: { label: string; icon: React.ReactNode; value: number; suffix?: string; detail: string }) {
  return (
    <div className="metric">
      <div className="metric-label">{icon}{label}</div>
      <div className="metric-value"><NumberTicker value={value} format={{ maximumFractionDigits: 0 }} />{suffix}</div>
      <div className="metric-detail">{detail}</div>
    </div>
  );
}

export function TelemetryView({ telemetry, status, graph, onRefresh }: { telemetry?: Telemetry; status?: Record<string, unknown>; graph?: GraphStatus; onRefresh: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<unknown[]>([]);
  const [searching, setSearching] = useState(false);
  const cpu = telemetry?.cpuPct ?? 0;
  const mem = telemetry?.memPct ?? 0;
  const disk = telemetry?.diskFreeGB ?? 0;
  const steps = useMemo(() => [
    { id: "cpu", label: "CPU under 80%", done: cpu < 80 },
    { id: "mem", label: "Memory under 80%", done: mem < 80 },
    { id: "disk", label: "Disk free above 20 GB", done: disk > 20 },
    { id: "graph", label: "Knowledge graph fresh", done: Boolean(graph?.ok && !graph?.stale) },
  ], [cpu, mem, disk, graph]);
  const search = async () => {
    if (!query.trim()) return;
    setSearching(true);
    try { const result = await api.graphSearch(query.trim()); setResults(result.results || []); } catch { setResults([]); } finally { setSearching(false); }
  };
  return (
    <div className="view-scroll ex-scroll">
      <div className="view">
        <div className="view-head">
          <div>
            <div className="view-kicker">runtime / local</div>
            <TextReveal as="h1" className="view-title" text="Runtime" by="word" stagger={45} />
            <p className="view-copy">Machine health, provider state, and the local graph in one quiet surface.</p>
          </div>
          <div className="view-actions"><Badge tone={status?.online ? "success" : "neutral"} dot>{status?.online ? "online" : "local"}</Badge><IconButton label="Refresh telemetry" icon={<RefreshCw size={15} />} onClick={onRefresh} /></div>
        </div>

        <div className="metric-grid">
          <Metric label="CPU load" icon={<Cpu size={13} />} value={cpu} suffix="%" detail={`${telemetry?.cpuLoad ?? 0} / ${telemetry?.cpuCores ?? 0} cores`} />
          <Metric label="Memory" icon={<Database size={13} />} value={mem} suffix="%" detail={`${telemetry?.memUsedGB ?? 0} / ${telemetry?.memTotalGB ?? 0} GB`} />
          <Metric label="Disk free" icon={<HardDrive size={13} />} value={disk} suffix=" GB" detail={telemetry?.platform || "workspace"} />
          <div className="metric"><div className="metric-label"><Timer size={13} />Uptime</div><div className="metric-value">{telemetry ? uptime(telemetry.uptimeSec) : "—"}</div><div className="metric-detail">{telemetry?.node || "node"}</div></div>
        </div>

        <div className="view-grid">
          <section className="panel">
            <h2 className="panel-title"><Activity size={14} /> Health</h2>
            <div className="panel-body"><ProgressTracker title="Machine headroom" steps={steps} /></div>
          </section>
          <section className="panel">
            <h2 className="panel-title"><Workflow size={14} /> Graph</h2>
            <div className="panel-body">
              <ChangeSummary title="Index" period={graph?.stale ? "stale" : "fresh"} changes={[
                { label: "Files", change: String(graph?.files ?? 0), tone: "neutral" },
                { label: "Nodes", change: String(graph?.nodes ?? 0), tone: "neutral" },
                { label: "Edges", change: String(graph?.edges ?? 0), tone: "good" },
              ]} />
            </div>
          </section>
        </div>

        <section className="panel" style={{ marginTop: 16 }}>
          <h2 className="panel-title"><Search size={14} /> Search the graph</h2>
          <p className="panel-sub">{graph?.files != null ? `${graph.files} files · ${graph.edges ?? 0} edges` : "Local symbol index"}</p>
          <div style={{ display: "flex", gap: 6 }}>
            <TextField value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void search(); }} placeholder="Search symbols, files, or endpoints" prefix={<Search size={13} />} aria-label="Search graph" />
            <Button variant="secondary" size="sm" loading={searching} onClick={() => void search()}>Search</Button>
          </div>
          {results.length ? <div className="graph-results">{results.slice(0, 8).map((item, index) => <div key={index} className="graph-result"><pre>{JSON.stringify(item).slice(0, 260)}</pre></div>)}</div> : <p className="panel-sub" style={{ marginTop: 10 }}>Search the index to inspect symbols and references.</p>}
        </section>
      </div>
    </div>
  );
}


const CREW = [
  { name: "Lead", role: "Plans the work, keeps the thread", color: "#d4d4d8", caps: ["Plan", "Route", "Summarize"] },
  { name: "Builder", role: "Writes and verifies changes", color: "#93c5fd", caps: ["Write", "Test", "Verify"] },
  { name: "Reviewer", role: "Checks the diff before merge", color: "#c4b5fd", caps: ["Diff", "Lint", "Report"] },
];

export function CrewView({ status }: { status?: Record<string, unknown> }) {
  const crew = (status?.crewDaemon || {}) as { running?: boolean; pid?: number | null; counts?: Record<string, number> };
  const counts = crew.counts || {};
  const running = Boolean(crew.running);
  const total = (counts.pending || 0) + (counts.running || 0) + (counts.done || 0) + (counts.failed || 0);
  return (
    <div className="view-scroll ex-scroll">
      <div className="view">
        <div className="view-head">
          <div>
            <div className="view-kicker">agent roster / local</div>
            <TextReveal as="h1" className="view-title" text="Agents" by="word" stagger={45} />
            <p className="view-copy">The roles Exelyn can hand work to. Open a session to watch them collaborate.</p>
          </div>
          <Badge tone={running ? "success" : "neutral"} dot live={running}>{running ? "running" : "idle"}</Badge>
        </div>
        <div className="view-grid">
          {CREW.map((member) => (
            <Card key={member.name}>
              <CardHeader icon={<Avatar name={member.name} kind="agent" size={32} shape="square" color={member.color} />} title={member.name} description={member.role} />
              <CardContent>
                <div className="crew-caps">{member.caps.map((cap) => <span key={cap} className="crew-cap">{cap}</span>)}</div>
                <div className="crew-foot">{running ? `Daemon running · pid ${crew.pid ?? "—"}` : total ? `${total} jobs recorded` : "Daemon idle"}</div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
