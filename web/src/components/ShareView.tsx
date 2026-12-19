import { ArrowLeft, Copy } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { Badge } from "../affectui/badge";
import { Button } from "../affectui/button";
import { CodeBlock } from "../affectui/code-block";
import { EmptyState } from "../affectui/empty-state";
import { IconButton } from "../affectui/icon-button";
import { SegmentedControl } from "../affectui/segmented-control";
import { TextField } from "../affectui/text-field";

export function ShareView({ id }: { id: string }) {
  const [events, setEvents] = useState<unknown[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.share(id).then((data) => { if (alive) setEvents(data.events || []); }).catch((err: Error) => { if (alive) setError(err.message); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [id]);

  const filtered = useMemo(() => events.filter((event) => {
    const item = event as { type?: string };
    return (filter === "all" || String(item.type || "").toLowerCase().includes(filter)) && (!query || JSON.stringify(event).toLowerCase().includes(query.toLowerCase()));
  }), [events, filter, query]);

  return (
    <div className="share-page">
      <header className="share-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <a href="/" aria-label="Back to workspace"><IconButton label="Back to workspace" icon={<ArrowLeft size={15} />} /></a>
          <div><div style={{ fontSize: 13, fontWeight: 560, color: "var(--ink)" }}>Shared trace</div><div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, color: "var(--faint)" }}>{id}</div></div>
        </div>
        <Button variant="secondary" size="sm" icon={<Copy size={13} />} onClick={() => void navigator.clipboard.writeText(JSON.stringify(filtered, null, 2))}>Copy events</Button>
      </header>
      <main className="share-main ex-scroll">
        <div className="share-inner">
          <div className="view-kicker">session replay</div>
          <h1 className="share-title">A session, without the noise.</h1>
          <p className="share-copy">Filter the recorded events and copy what matters.</p>
          <div className="share-filters">
            <SegmentedControl options={[{ value: "all", label: "All" }, { value: "token", label: "Tokens" }, { value: "tool", label: "Tools" }, { value: "error", label: "Errors" }, { value: "final", label: "Final" }]} value={filter} onChange={setFilter} variant="buttons" size="sm" />
            <div className="share-search"><TextField value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search events" aria-label="Search events" size="sm" /></div>
          </div>
          <div className="share-events">
            {loading ? <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>{[0, 1, 2, 3].map((item) => <div key={item} style={{ height: 54, borderRadius: 10, background: "rgba(255,255,255,.03)" }} />)}</div> : error ? <p style={{ padding: "24px 0", textAlign: "center", fontSize: 12, color: "var(--danger)" }}>{error}</p> : filtered.length ? filtered.map((event, index) => {
              const item = event as { type?: string; ts?: number };
              return <details key={index} className="share-event"><summary><span className="share-time">{item.ts ? new Date(item.ts).toLocaleTimeString() : "—"}</span><span className="share-type" data-error={String(item.type || "").includes("error") || undefined}>{String(item.type || "event")}</span><Badge tone="neutral" size="sm">json</Badge><span className="share-open">open</span></summary><CodeBlock code={JSON.stringify(event, null, 2)} language="json" filename="event.json" maxHeight={320} /></details>;
            }) : <EmptyState title="No matching events" text="Try another filter or search term." />}
          </div>
        </div>
      </main>
    </div>
  );
}
