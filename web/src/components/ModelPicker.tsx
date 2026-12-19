import { Check, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Provider, ProviderModel } from "../lib/types";
import { api } from "../lib/api";
import { Badge } from "../affectui/badge";
import { Button } from "../affectui/button";
import { Dialog } from "../affectui/dialog";
import { ScrollArea } from "../affectui/scroll-area";
import { Select } from "../affectui/select";
import { Skeleton } from "../affectui/skeleton";
import { TextField } from "../affectui/text-field";

export function ModelPicker({ open, onClose, providers, activeProvider, activeModel, onSelect }: {
  open: boolean;
  onClose: () => void;
  providers: Provider[];
  activeProvider: string;
  activeModel: string;
  onSelect: (provider: string, model: string) => Promise<void> | void;
}) {
  const [provider, setProvider] = useState(activeProvider || providers[0]?.id || "nvidia");
  const [models, setModels] = useState<ProviderModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setProvider(activeProvider || providers[0]?.id || "nvidia");
  }, [open, activeProvider, providers]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true); setError("");
    api.models(provider).then((data) => { if (alive) setModels(data.models || []); }).catch((err: Error) => { if (alive) setError(err.message); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, provider]);

  const filtered = useMemo(() => models.filter((model) => `${model.id} ${model.name || ""}`.toLowerCase().includes(query.toLowerCase())), [models, query]);
  const free = filtered.filter((model) => model.free);
  const paid = filtered.filter((model) => !model.free);
  const row = (model: ProviderModel) => {
    const active = model.id === activeModel;
    const detail = [model.context ? `${Math.round(model.context / 1000)}k context` : "", model.vision ? "vision" : "", model.tools === false ? "no tools" : ""].filter(Boolean).join(" · ");
    return (
      <Button key={model.id} variant="ghost" onClick={() => { void onSelect(provider, model.id); onClose(); }} style={{ width: "100%", height: "auto", justifyContent: "flex-start", gap: 8, padding: "8px 9px", textAlign: "left" }}>
        <span style={{ minWidth: 0, flex: 1 }}>
          <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 12, color: active ? "var(--ink)" : "var(--muted)" }}>{model.name || model.id}</span>
          <span style={{ display: "block", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--font-mono)", fontSize: 9.5, color: "var(--faint)" }}>{model.id}{detail ? ` · ${detail}` : ""}</span>
        </span>
        {active ? <Check size={13} style={{ flexShrink: 0, color: "var(--ink)" }} /> : null}
      </Button>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }} title="Choose a model" description="Pick the provider and model for the next turn." size="md">
      <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
        <Select options={providers.filter((item) => !item.retired).map((item) => ({ value: item.id, label: item.name, description: item.local ? "local" : item.freeTier ? "free tier" : item.id }))} value={provider} onChange={setProvider} aria-label="Provider" />
        <TextField value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a model" prefix={<Search size={13} />} aria-label="Find a model" size="sm" clearable />
        <ScrollArea maxHeight={330} fade>
          {loading ? <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>{[0, 1, 2, 3, 4].map((item) => <Skeleton key={item} height={38} radius={8} />)}</div> : error ? <p style={{ margin: 0, padding: "12px 4px", fontSize: 11.5, color: "var(--danger)" }}>{error}</p> : (
            <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
              {free.length ? <div style={{ padding: "6px 6px 3px", fontFamily: "var(--font-mono)", fontSize: 9, letterSpacing: ".12em", textTransform: "uppercase", color: "var(--faint)" }}>Free</div> : null}
              {free.map(row)}
              {paid.length ? <div style={{ padding: "9px 6px 3px", fontFamily: "var(--font-mono)", fontSize: 9, letterSpacing: ".12em", textTransform: "uppercase", color: "var(--faint)" }}>Paid</div> : null}
              {paid.map(row)}
              {!filtered.length ? <p style={{ margin: 0, padding: "12px 4px", fontSize: 11.5, color: "var(--faint)" }}>No models found.</p> : null}
            </div>
          )}
        </ScrollArea>
        <div style={{ display: "flex", justifyContent: "flex-end" }}><Badge tone="neutral" size="sm">active: {activeProvider} · {activeModel}</Badge></div>
      </div>
    </Dialog>
  );
}
