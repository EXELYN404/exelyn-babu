import { Activity, Database, Server } from "lucide-react";
import { ChartChannelBreakdown, type BreakdownPeriod } from "./design-for-ai/chart-channel-breakdown";
import { JsonInspector } from "./design-for-ai/devtools-json-inspector";
import { InlineAlert } from "./design-for-ai/feedback-inline-alert";
import { TabsUnderlineGlide } from "./design-for-ai/tabs-underline-glide";
import type { GraphStatus, Telemetry } from "../lib/types";

type Props = {
  telemetry?: Telemetry;
  status: Record<string, unknown>;
  graph?: GraphStatus;
  online: boolean;
  theme: "dark" | "light";
  accent: string;
  onRefresh: () => void;
};

export function RuntimeSurface({ telemetry, status, graph, online, theme, accent, onRefresh }: Props) {
  const channels = [
    { name: "CPU", value: Number(telemetry?.cpuPct || 0) },
    { name: "Memory", value: Number(telemetry?.memPct || 0) },
  ];
  const periods: BreakdownPeriod[] = [{
    key: "live",
    label: "Live",
    caption: telemetry ? `${telemetry.platform || "host"} · ${telemetry.node || "local"} · ${telemetry.uptimeSec ? `${Math.floor(telemetry.uptimeSec / 60)} min uptime` : "uptime unknown"}` : "No host sample",
    channels,
  }];
  const live = (
    <div className="space-y-4">
      {telemetry ? <ChartChannelBreakdown title="Host load (%)" periods={periods} defaultPeriod="live" format="number" theme={theme} accent={accent} /> : (
        <InlineAlert title="Telemetry unavailable" description="The local runtime did not return a host sample." tone="warning" actionLabel="Refresh" onAction={onRefresh} theme={theme} />
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Fact label="CPU cores" value={telemetry?.cpuCores ? String(telemetry.cpuCores) : "—"} icon={<Server className="size-3.5" aria-hidden="true" />} />
        <Fact label="Memory" value={telemetry?.memTotalGB ? `${telemetry.memUsedGB ?? 0} / ${telemetry.memTotalGB} GB` : "—"} icon={<Activity className="size-3.5" aria-hidden="true" />} />
        <Fact label="Graph" value={graph?.files !== undefined ? `${graph.files} files` : "—"} icon={<Database className="size-3.5" aria-hidden="true" />} />
      </div>
    </div>
  );
  return (
    <div className="space-y-4">
      <div className={`flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.14em] ${online ? "text-emerald-300/80" : "text-amber-300/80"}`}>
        <span className={`size-1.5 rounded-full ${online ? "bg-emerald-300" : "bg-amber-300"}`} />
        {online ? "runtime online" : "runtime offline"}
      </div>
      <TabsUnderlineGlide
        label="Runtime"
        items={[
          { value: "live", label: "Live", content: live },
          { value: "status", label: "Status", content: <JsonInspector title="Runtime status" data={status as never} rootLabel="status" theme={theme} /> },
          { value: "graph", label: "Graph", content: <JsonInspector title="Living graph" data={(graph || {}) as never} rootLabel="graph" theme={theme} /> },
        ]}
        defaultValue="live"
        theme={theme}
        accent={accent}
      />
    </div>
  );
}

function Fact({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="surface-card rounded-[14px] p-3">
      <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] surface-label">{icon}{label}</p>
      <p className="mt-2 text-[15px] font-medium tracking-[-0.02em] surface-copy">{value}</p>
    </div>
  );
}
