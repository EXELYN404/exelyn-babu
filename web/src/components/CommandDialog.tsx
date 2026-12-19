import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { CommandInfo } from "../lib/types";
import { Badge } from "../affectui/badge";
import { Button } from "../affectui/button";
import { Dialog } from "../affectui/dialog";
import { Kbd } from "../affectui/kbd";
import { ScrollArea } from "../affectui/scroll-area";
import { TextField } from "../affectui/text-field";

export function CommandDialog({ open, onClose, commands, onSelect }: { open: boolean; onClose: () => void; commands: CommandInfo[]; onSelect: (name: string) => void }) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => commands.filter((command) => `${command.name} ${command.description} ${command.group} ${command.aliases.join(" ")}`.toLowerCase().includes(query.toLowerCase())), [commands, query]);
  const groups = useMemo(() => {
    const map = new Map<string, CommandInfo[]>();
    for (const command of filtered) { const list = map.get(command.group) || []; list.push(command); map.set(command.group, list); }
    return [...map.entries()];
  }, [filtered]);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }} title="Commands" description="Run a workspace command without leaving the keyboard." size="lg">
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <TextField autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search commands…" prefix={<Search size={13} />} aria-label="Search commands" clearable />
        <ScrollArea maxHeight={420} fade>
          {groups.length ? groups.map(([group, items]) => (
            <div key={group} style={{ marginBottom: 8 }}>
              <div style={{ padding: "5px 6px", fontFamily: "var(--font-mono)", fontSize: 9, letterSpacing: ".12em", textTransform: "uppercase", color: "var(--faint)" }}>{group}</div>
              {items.map((command) => (
                <Button key={command.name} variant="ghost" onClick={() => { onSelect(command.name); onClose(); }} style={{ width: "100%", height: "auto", justifyContent: "space-between", padding: "8px 8px", textAlign: "left" }}>
                  <span style={{ minWidth: 0 }}><span style={{ display: "block", fontFamily: "var(--font-mono)", fontSize: 11.5, color: "var(--ink)" }}>/{command.name}</span><span style={{ display: "block", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 10.5, color: "var(--faint)" }}>{command.description}</span></span>
                  {command.danger ? <Badge tone="danger" size="sm">danger</Badge> : <Kbd keys="↵" size="sm" />}
                </Button>
              ))}
            </div>
          )) : <p style={{ margin: 0, padding: "18px 6px", fontSize: 12, color: "var(--faint)" }}>No commands found.</p>}
        </ScrollArea>
      </div>
    </Dialog>
  );
}
