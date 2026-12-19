import { ChevronLeft, Play, RefreshCw, Terminal, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ChatMessage } from "../lib/types";
import { api, streamExec } from "../lib/api";
import { Badge } from "../affectui/badge";
import { Button } from "../affectui/button";
import { CodeBlock } from "../affectui/code-block";
import { EmptyState } from "../affectui/empty-state";
import { IconButton } from "../affectui/icon-button";
import { ProgressTracker } from "../affectui/progress-tracker";
import { SegmentedControl } from "../affectui/segmented-control";
import { TextField } from "../affectui/text-field";
import { TreeView, type TreeNode } from "../affectui/tree-view";
import { FileGlyph, FolderGlyph } from "./Icons";
import { languageFor } from "../lib/format";

type Entry = { name: string; path: string; type: "file" | "dir"; size: number; mtime: number };
type Tab = "files" | "preview" | "plan" | "output";

function ExecPanel() {
  const [command, setCommand] = useState("git status --short");
  const [output, setOutput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [abort, setAbort] = useState<AbortController | null>(null);
  const run = async () => {
    if (!command.trim() || busy) return;
    setBusy(true); setOutput(""); setError("");
    const controller = new AbortController();
    setAbort(controller);
    try {
      await streamExec(command, { signal: controller.signal, onEvent: (event) => {
        const data = event.data as { text?: string; code?: number; error?: string };
        if (event.event === "chunk") setOutput((value) => `${value}${data.text || ""}`);
        if (event.event === "exit") { setOutput((value) => `${value}\n\n[exit ${data.code ?? 0}]`); if (data.error) setError(data.error); }
      } });
    } catch (err) { setError(err instanceof Error ? err.message : "Command failed"); } finally { setBusy(false); setAbort(null); }
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", gap: 5 }}>
        <TextField value={command} onChange={(event) => setCommand(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void run(); }} size="sm" prefix={<Terminal size={12} />} aria-label="Command" />
        <Button variant={busy ? "destructive" : "secondary"} size="sm" icon={<Play size={12} />} onClick={() => { if (busy) { abort?.abort(); setBusy(false); } else void run(); }}>{busy ? "Stop" : "Run"}</Button>
      </div>
      {error ? <p style={{ margin: 0, fontSize: 10.5, color: "var(--danger)" }}>{error}</p> : null}
      <CodeBlock code={output || (busy ? "Waiting for output…" : "Run a command in the workspace.")} language="bash" filename="terminal" maxHeight={260} copyable={Boolean(output)} />
    </div>
  );
}

export function Inspector({ open, onClose, activePath, onOpenFile, messages }: { open: boolean; onClose: () => void; activePath: string; onOpenFile: (path: string) => void; messages: ChatMessage[] }) {
  const [tab, setTab] = useState<Tab>("files");
  const [dir, setDir] = useState(".");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [file, setFile] = useState<{ path: string; content: string } | null>(null);
  const [fileError, setFileError] = useState("");

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    api.files(dir).then((data) => { if (alive) setEntries(data.entries || []); }).catch(() => { if (alive) setEntries([]); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [dir, open, refresh]);

  useEffect(() => {
    if (!activePath) return;
    let alive = true;
    setTab("preview"); setFileError("");
    api.file(activePath).then((data) => { if (alive) setFile({ path: data.path, content: data.content }); }).catch((err: Error) => { if (alive) setFileError(err.message); });
    return () => { alive = false; };
  }, [activePath]);

  const nodes = useMemo<TreeNode[]>(() => {
    const items: TreeNode[] = entries.map((entry) => ({ id: entry.path, label: entry.name, icon: entry.type === "dir" ? <FolderGlyph /> : <FileGlyph name={entry.name} />, meta: entry.type === "dir" ? undefined : `${Math.max(1, Math.round(entry.size / 1024))}k` }));
    if (dir !== ".") items.unshift({ id: "..", label: "..", icon: <ChevronLeft size={14} /> });
    return items;
  }, [entries, dir]);

  const plan = [...messages].reverse().find((message) => message.role === "plan" || message.steps?.length);
  const steps = (plan?.steps || []).map((label, index) => ({ id: String(index), label, done: index === 0 }));

  if (!open) return null;
  return (
    <>
      <div className="inspector-scrim" onClick={onClose} />
      <aside className="inspector" aria-label="Inspector">
        <div className="inspector-head">
          <SegmentedControl options={[{ value: "files", label: "Files" }, { value: "preview", label: "Preview" }, { value: "plan", label: "Plan" }, { value: "output", label: "Output" }]} value={tab} onChange={(value) => setTab(value as Tab)} variant="underline" size="sm" />
          <IconButton label="Close inspector" icon={<X size={15} />} onClick={onClose} />
        </div>
        <div className="inspector-body ex-scroll">
          {tab === "files" ? (
            <>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, padding: "2px 4px 8px" }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--faint)" }}>/{dir}</span>
                <div style={{ display: "flex", gap: 2 }}>
                  {dir !== "." ? <IconButton label="Parent folder" icon={<ChevronLeft size={13} />} onClick={() => setDir(dir.split("/").slice(0, -1).join("/") || ".")} /> : null}
                  <IconButton label="Refresh files" icon={<RefreshCw size={12} />} onClick={() => setRefresh((value) => value + 1)} />
                </div>
              </div>
              {loading ? <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>{[0, 1, 2, 3, 4].map((item) => <div key={item} style={{ height: 27, borderRadius: 7, background: "rgba(255,255,255,.035)" }} />)}</div> : nodes.length ? <TreeView items={nodes} onSelect={(id) => { const entry = entries.find((item) => item.path === id); if (id === "..") setDir(dir.split("/").slice(0, -1).join("/") || "."); else if (entry?.type === "dir") setDir(entry.path); else if (entry) onOpenFile(entry.path); }} aria-label="Workspace files" /> : <EmptyState bare title="Empty folder" text="Nothing to show in this directory." />}
            </>
          ) : null}
          {tab === "preview" ? (
            fileError ? <p style={{ margin: 0, padding: "12px 4px", fontSize: 11.5, color: "var(--danger)" }}>{fileError}</p> : file ? <CodeBlock code={file.content} language={languageFor(file.path)} filename={file.path.split("/").pop() || file.path} maxHeight={620} showLineNumbers /> : <EmptyState bare title="No file selected" text="Choose a file from the workspace tree to inspect it." />
          ) : null}
          {tab === "plan" ? (steps.length ? <ProgressTracker title="Execution plan" steps={steps} /> : <EmptyState bare title="No plan yet" text="Plans appear here while the agent works." />) : null}
          {tab === "output" ? <ExecPanel /> : null}
        </div>
      </aside>
    </>
  );
}
