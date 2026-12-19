import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronRight, FileCode2, Folder, Play, RefreshCw, Terminal, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ChatMessage } from "../lib/types";
import { api, streamExec } from "../lib/api";
import { CodeBlock } from "./design-for-ai/devtools-code-block";
import { TabsUnderlineGlide } from "./design-for-ai/tabs-underline-glide";
import { cx } from "./ui";

type Entry = { name: string; path: string; type: "file" | "dir"; size: number; mtime: number };

function FileTree({ entries, onOpen, activePath, onDir }: { entries: Entry[]; onOpen: (path: string) => void; activePath: string; onDir: (path: string) => void }) {
  return (
    <div className="space-y-0.5">
      {entries.map((entry) => (
        <button key={entry.path} type="button" onClick={() => entry.type === "dir" ? onDir(entry.path) : onOpen(entry.path)} className={cx("flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-colors", activePath === entry.path ? "bg-white/[0.07] text-[var(--ink)]" : "text-[var(--muted)] hover:bg-white/[0.04] hover:text-[var(--ink)]")}>
          {entry.type === "dir" ? <Folder size={13} className="text-[var(--faint)]" /> : <FileCode2 size={13} className="text-[var(--faint)]" />}
          <span className="min-w-0 flex-1 truncate">{entry.name}</span>
          {entry.type === "dir" ? <ChevronRight size={12} className="text-[var(--faint)]" /> : null}
        </button>
      ))}
    </div>
  );
}

function PlanPanel({ messages }: { messages: ChatMessage[] }) {
  const plan = [...messages].reverse().find((message) => message.role === "plan" || message.steps?.length);
  const steps = plan?.steps || [];
  if (!steps.length) return <p className="px-2 py-4 text-[12px] leading-relaxed text-[var(--faint)]">Plans appear here while the agent works.</p>;
  return <ol className="space-y-2 px-1">{steps.map((step, index) => <li key={index} className="flex gap-3 text-[12.5px] leading-relaxed text-[var(--muted)]"><span className="w-4 shrink-0 text-[11px] tabular-nums text-[var(--faint)]">{index + 1}</span>{step}</li>)}</ol>;
}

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
    } catch (err) { setError(err instanceof Error ? err.message : "Command failed"); }
    finally { setBusy(false); setAbort(null); }
  };
  return (
    <div className="flex h-full min-h-[260px] flex-col">
      <div className="flex items-center gap-1">
        <div className="relative min-w-0 flex-1"><Terminal size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--faint)]" /><input value={command} onChange={(event) => setCommand(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void run(); }} className="h-8 w-full rounded-lg bg-white/[0.045] pl-8 pr-2 font-mono text-[10.5px] text-[var(--ink)] outline-none focus:bg-white/[0.065]" aria-label="Command" /></div>
        <button type="button" aria-label={busy ? "Stop command" : "Run command"} onClick={() => { if (busy) { abort?.abort(); setBusy(false); } else void run(); }} className="grid size-8 place-items-center rounded-lg text-[var(--faint)] hover:bg-white/[0.06] hover:text-[var(--ink)]">{busy ? <X size={13} /> : <Play size={13} />}</button>
      </div>
      {error ? <p className="mt-2 text-[11px] text-[#f87171]">{error}</p> : null}
      <pre className="ex-scroll mt-2 min-h-0 flex-1 overflow-auto rounded-xl bg-[#0d0d10] p-3 font-mono text-[10.5px] leading-relaxed text-[#b7b7bf]">{output || (busy ? "Waiting for output…" : "Run a command in the workspace.")}</pre>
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

  const filesContent = (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1"><span className="truncate text-[11px] text-[var(--faint)]">/{dir}</span><button type="button" aria-label="Refresh files" onClick={() => setRefresh((value) => value + 1)} className="grid size-7 place-items-center rounded-lg text-[var(--faint)] hover:bg-white/[0.06] hover:text-[var(--ink)]"><RefreshCw size={12} /></button></div>
      {loading ? <div className="space-y-1">{[0, 1, 2, 3, 4, 5].map((item) => <div key={item} className="h-7 animate-pulse rounded-lg bg-white/[0.035]" />)}</div> : entries.length ? <FileTree entries={entries} activePath={activePath} onOpen={onOpenFile} onDir={setDir} /> : <p className="px-2 py-4 text-[12px] text-[var(--faint)]">This folder is empty.</p>}
    </div>
  );
  const previewContent = fileError ? <p className="text-[12px] leading-relaxed text-[#f87171]">{fileError}</p> : file ? <CodeBlock theme="dark" files={[{ id: file.path, name: file.path.split("/").pop() || file.path, lines: file.content.split("\n") }]} file={file.path.split("/").pop() || file.path} accent="#f4f4f5" /> : <p className="px-2 py-4 text-[12px] text-[var(--faint)]">Choose a file to preview it.</p>;
  const items = [
    { value: "files", label: "Files", content: filesContent },
    { value: "preview", label: "Preview", content: previewContent },
    { value: "plan", label: "Plan", content: <PlanPanel messages={messages} /> },
    { value: "output", label: "Output", content: <ExecPanel /> },
  ];

  const panel = (
    <div className="flex h-full min-h-0 flex-col bg-[#0b0b0e]">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-3">
        <TabsUnderlineGlide items={items.map(({ value, label }) => ({ value, label, content: null }))} value={tab} onValueChange={setTab} counts={false} theme="dark" accent="#f4f4f5" indicator="underline" className="min-w-0 flex-1 [&>div:last-child]:hidden" />
        <button type="button" onClick={onClose} aria-label="Close inspector" className="grid size-8 shrink-0 place-items-center rounded-lg text-[var(--faint)] hover:bg-white/[0.06] hover:text-[var(--ink)]"><X size={15} /></button>
      </div>
      <div className="ex-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4">{items.find((item) => item.value === tab)?.content}</div>
    </div>
  );

  return (
    <AnimatePresence>
      {open ? (
        <motion.aside key="desktop" initial={reduce ? { opacity: 0 } : { width: 0, opacity: 0 }} animate={reduce ? { opacity: 1 } : { width: 360, opacity: 1 }} exit={reduce ? { opacity: 0 } : { width: 0, opacity: 0 }} transition={reduce ? { duration: 0.12 } : { type: "spring", stiffness: 340, damping: 38 }} className="hidden min-w-0 shrink-0 overflow-hidden lg:block">
          <div className="h-full w-[360px]">{panel}</div>
        </motion.aside>
      ) : null}
      {open ? (
        <motion.div key="mobile" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="ex-scrim fixed inset-0 z-40 lg:hidden" onClick={onClose}>
          <motion.div initial={reduce ? false : { x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "spring", stiffness: 380, damping: 38 }} onClick={(event) => event.stopPropagation()} className="absolute inset-y-0 right-0 w-[92vw] max-w-[380px] overflow-hidden bg-[#0b0b0e] shadow-[-24px_0_80px_-32px_rgba(0,0,0,0.95)]">{panel}</motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
