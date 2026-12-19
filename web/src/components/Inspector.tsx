import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronRight, FileCode2, Folder, Play, RefreshCw, Terminal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatMessage } from "../lib/types";
import { api, streamExec } from "../lib/api";
import { CodeBlock } from "./design-for-ai/devtools-code-block";
import { TabsUnderlineGlide } from "./design-for-ai/tabs-underline-glide";
import { Badge, EmptyState, IconButton, Skeleton, cx } from "./ui";

type Entry = { name: string; path: string; type: "file" | "dir"; size: number; mtime: number };

function FileTree({ entries, onOpen, activePath, onDir }: { entries: Entry[]; onOpen: (path: string) => void; activePath: string; onDir: (path: string) => void }) {
  return (
    <div className="space-y-0.5">
      {entries.map((entry) => (
        <button key={entry.path} type="button" onClick={() => entry.type === "dir" ? onDir(entry.path) : onOpen(entry.path)} className={cx("flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left font-mono text-[11px] transition-colors", activePath === entry.path ? "bg-white/[0.07] text-[var(--ink)]" : "text-[var(--muted)] hover:bg-white/[0.035] hover:text-[var(--ink)]")}>
          {entry.type === "dir" ? <Folder size={12} className="text-[#d9f99d]" /> : <FileCode2 size={12} className="text-[var(--faint)]" />}
          <span className="min-w-0 flex-1 truncate">{entry.name}{entry.type === "dir" ? "/" : ""}</span>
          {entry.type === "dir" ? <ChevronRight size={11} /> : <span className="font-mono text-[9px] text-[var(--faint)]">{Math.max(1, Math.round(entry.size / 1024))}k</span>}
        </button>
      ))}
    </div>
  );
}

function PlanPanel({ messages }: { messages: ChatMessage[] }) {
  const plan = [...messages].reverse().find((message) => message.role === "plan" || message.steps?.length);
  const steps = plan?.steps || [];
  if (!steps.length) return <EmptyState title="No active plan" body="Plans and todo steps appear here while the agent works." />;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between"><Badge tone="accent">active plan</Badge><span className="font-mono text-[9px] text-[var(--faint)]">{steps.length} steps</span></div>
      {steps.map((step, index) => <div key={index} className="flex gap-2.5 rounded-[8px] border border-[var(--hairline)] bg-white/[0.02] p-2.5"><span className="font-mono text-[9px] tabular-nums text-[var(--faint)]">{String(index + 1).padStart(2, "0")}</span><span className="text-[11.5px] leading-relaxed text-[var(--muted)]">{step}</span></div>)}
    </div>
  );
}

function ExecPanel() {
  const [command, setCommand] = useState("git status --short");
  const [output, setOutput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const abort = useRef<AbortController | null>(null);
  const run = async () => {
    if (!command.trim() || busy) return;
    setBusy(true); setOutput(""); setError("");
    abort.current = new AbortController();
    try {
      await streamExec(command, { signal: abort.current.signal, onEvent: (event) => {
        const data = event.data as { text?: string; code?: number; error?: string };
        if (event.event === "chunk") setOutput((value) => `${value}${data.text || ""}`);
        if (event.event === "exit") { setOutput((value) => `${value}\n\n[exit ${data.code ?? 0}]`); if (data.error) setError(data.error); }
      } });
    } catch (err) { setError(err instanceof Error ? err.message : "Command failed"); }
    finally { setBusy(false); abort.current = null; }
  };
  return (
    <div className="flex h-full min-h-[280px] flex-col">
      <div className="flex gap-1.5">
        <div className="relative min-w-0 flex-1"><Terminal size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--faint)]" /><input value={command} onChange={(event) => setCommand(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void run(); }} className="h-9 w-full rounded-[8px] border border-[var(--hairline)] bg-[#0d0d0f] pl-8 pr-2 font-mono text-[10.5px] text-[var(--ink)] outline-none focus:border-[var(--hairline-strong)]" aria-label="Command" /></div>
        <IconButton label={busy ? "Stop command" : "Run command"} onClick={() => { if (busy) { abort.current?.abort(); setBusy(false); } else void run(); }} active={busy}>{busy ? <X size={14} /> : <Play size={14} />}</IconButton>
      </div>
      {error ? <p className="mt-2 text-[11px] text-[#f87171]">{error}</p> : null}
      <pre className="ex-scroll mt-2 min-h-0 flex-1 overflow-auto rounded-[8px] border border-[var(--hairline)] bg-[#0d0d0f] p-2.5 font-mono text-[10.5px] leading-relaxed text-[#b7b7bf]">{output || (busy ? "waiting for output…" : "Run a command in the workspace. Output streams live.")}</pre>
    </div>
  );
}

export function Inspector({ open, onClose, activePath, onOpenFile, messages }: { open: boolean; onClose: () => void; activePath: string; onOpenFile: (path: string) => void; messages: ChatMessage[] }) {
  const reduce = useReducedMotion();
  const [tab, setTab] = useState("files");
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
    setTab("preview");
    setFileError("");
    api.file(activePath).then((data) => { if (alive) setFile({ path: data.path, content: data.content }); }).catch((err: Error) => { if (alive) setFileError(err.message); });
    return () => { alive = false; };
  }, [activePath]);

  const files = useMemo(() => entries.filter((entry) => entry.type === "file"), [entries]);
  const filesContent = (
    <div className="space-y-2">
      <div className="flex items-center justify-between"><span className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">/{dir}</span><IconButton label="Refresh files" onClick={() => setRefresh((value) => value + 1)}><RefreshCw size={12} /></IconButton></div>
      {loading ? <div className="space-y-1.5">{[0, 1, 2, 3, 4, 5].map((item) => <Skeleton key={item} className="h-6" />)}</div> : entries.length ? <FileTree entries={entries} activePath={activePath} onOpen={onOpenFile} onDir={setDir} /> : <p className="p-2 text-[11px] text-[var(--faint)]">This folder is empty.</p>}
    </div>
  );
  const previewContent = fileError ? <p className="text-[11px] leading-relaxed text-[#f87171]">{fileError}</p> : file ? <CodeBlock theme="dark" files={[{ id: file.path, name: file.path.split("/").pop() || file.path, lines: file.content.split("\n") }]} file={file.path.split("/").pop() || file.path} accent="#d9f99d" /> : <EmptyState title="No file open" body="Choose a file from Files or click a path in the transcript." />;
  const items = [
    { value: "files", label: "Files", content: filesContent },
    { value: "preview", label: "Preview", content: previewContent },
    { value: "plan", label: "Plan", content: <PlanPanel messages={messages} /> },
    { value: "output", label: "Output", content: <ExecPanel /> },
  ];

  return (
    <AnimatePresence>
      {open ? (
        <motion.aside initial={reduce ? { opacity: 0 } : { width: 0, opacity: 0 }} animate={reduce ? { opacity: 1 } : { width: "35%", opacity: 1 }} exit={reduce ? { opacity: 0 } : { width: 0, opacity: 0 }} transition={reduce ? { duration: 0.12 } : { type: "spring", stiffness: 340, damping: 38 }} className="hidden min-w-0 shrink-0 overflow-hidden border-l border-[var(--hairline)] bg-[#0b0b0d] xl:block">
          <div className="flex h-full w-full min-w-[300px] flex-col">
            <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-[var(--hairline)] px-3"><div><div className="font-display text-[13px] font-medium tracking-[-0.02em] text-[var(--ink)]">Inspector</div><div className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">files · preview · plan · output</div></div><IconButton label="Close inspector" onClick={onClose}><X size={14} /></IconButton></div>
            <div className="ex-scroll min-h-0 flex-1 overflow-y-auto p-3">
              <TabsUnderlineGlide items={items} value={tab} onValueChange={(value) => setTab(value)} counts={false} theme="dark" accent="#d9f99d" indicator="underline" className="w-full" />
            </div>
            <div className="flex items-center justify-between border-t border-[var(--hairline)] px-3 py-2"><span className="font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--faint)]">{files.length} files</span><Badge tone="neutral">read-only preview</Badge></div>
          </div>
        </motion.aside>
      ) : null}
      {open ? <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="ex-scrim fixed inset-0 z-30 xl:hidden" onClick={onClose}><motion.div initial={reduce ? false : { y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ type: "spring", stiffness: 360, damping: 36 }} onClick={(event) => event.stopPropagation()} className="absolute inset-x-0 bottom-0 top-[18%] overflow-hidden rounded-t-[18px] border-t border-[var(--hairline-strong)] bg-[#0b0b0d]"><div className="flex h-12 items-center justify-between border-b border-[var(--hairline)] px-4"><span className="font-display text-[14px]">Inspector</span><IconButton label="Close inspector" onClick={onClose}><X size={15} /></IconButton></div><div className="ex-scroll h-[calc(100%-48px)] overflow-y-auto p-3"><TabsUnderlineGlide items={items} value={tab} onValueChange={(value) => setTab(value)} counts={false} theme="dark" accent="#d9f99d" indicator="underline" /></div></motion.div></motion.div> : null}
    </AnimatePresence>
  );
}
