import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowDown, Check, ChevronDown, Copy, Sparkles, Volume2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatMessage, DiffPayload } from "../lib/types";
import { AgentToolCall } from "./design-for-ai/agent-tool-call";
import { AiThinkingStates } from "./design-for-ai/ai-thinking-states";
import { Badge, IconButton, Markdown, cx } from "./ui";

const CREW_TONE: Record<string, string> = { PM: "#d9f99d", Architect: "#7dd3fc", Researcher: "#c4b5fd", Builder: "#fbbf24", QA: "#f87171" };

function ToolArgs(args?: Record<string, unknown>) {
  if (!args) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") out[key] = value;
    else if (value != null) out[key] = JSON.stringify(value).slice(0, 500);
  }
  return out;
}

function DiffCard({ diff, approval, onApprove, onReject }: { diff: DiffPayload; approval?: ChatMessage["approval"]; onApprove?: () => void; onReject?: () => void }) {
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(true);
  const lines = diff.hunks.flatMap((hunk) => [{ type: " ", text: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@` }, ...hunk.lines]);
  return (
    <motion.div initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} className="overflow-hidden rounded-[12px] border border-[var(--hairline)] bg-[#0d0d0f]">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--hairline)] px-3.5 py-2.5"><div className="flex items-center gap-2"><Badge tone={approval?.status === "pending" ? "warning" : "success"}>{approval?.status === "pending" ? "review" : "diff"}</Badge><span className="font-mono text-[10px] text-[var(--faint)]">+{diff.added} · -{diff.removed}</span></div><button type="button" onClick={() => setOpen((value) => !value)} className="flex items-center gap-1 font-mono text-[9.5px] uppercase tracking-[0.1em] text-[var(--faint)] hover:text-[var(--ink)]">{open ? "hide" : "show"} hunks <ChevronDown size={12} className={cx("transition-transform", open && "rotate-180")} /></button></div>
      <AnimatePresence initial={false}>{open ? <motion.div initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} className="overflow-hidden"><div className="ex-scroll max-h-[320px] overflow-auto py-1 font-mono text-[11px] leading-[1.65]">{lines.map((line, index) => { const type = String(line.type); return <div key={index} className={cx("whitespace-pre-wrap px-3.5", type === "+" ? "bg-[#6ee7b7]/[0.055] text-[#9ff3cf]" : type === "-" ? "bg-[#f87171]/[0.055] text-[#fca5a5]" : "text-[var(--muted)]")}>{type === " " ? " " : type}{line.text}</div>; })}</div></motion.div> : null}</AnimatePresence>
      {approval?.status === "pending" ? <div className="flex items-center justify-end gap-2 border-t border-[var(--hairline)] px-3 py-2.5"><button type="button" onClick={onReject} className="rounded-[7px] px-2.5 py-1.5 text-[11px] font-medium text-[var(--muted)] hover:bg-white/[0.05] hover:text-[var(--ink)]">Reject</button><button type="button" onClick={onApprove} className="rounded-[7px] bg-[#d9f99d] px-2.5 py-1.5 text-[11px] font-semibold text-[#101013] hover:bg-[#e5ffb8]">Apply changes</button></div> : null}
    </motion.div>
  );
}

function ApprovalCard({ message, onApprove, onReject, onAlways }: { message: ChatMessage; onApprove: () => void; onReject: () => void; onAlways: () => void }) {
  const approval = message.approval;
  const pending = approval?.status === "pending";
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={cx("rounded-[12px] border p-3.5", pending ? "border-[#fbbf24]/25 bg-[#fbbf24]/[0.045]" : "border-[var(--hairline)] bg-white/[0.025]")}>
      <div className="flex items-start justify-between gap-3"><div><div className="flex items-center gap-2"><Badge tone={pending ? "warning" : "success"}>{pending ? "waiting for you" : "resolved"}</Badge><span className="font-mono text-[10px] text-[var(--faint)]">{approval?.tool || message.name || "tool"}</span></div><p className="mt-2 text-[12.5px] leading-relaxed text-[var(--muted)]">{message.content || approval?.description || "This action can modify your workspace."}</p></div></div>
      {pending ? <div className="mt-3 flex flex-wrap justify-end gap-2"><button type="button" onClick={onReject} className="rounded-[7px] px-2.5 py-1.5 text-[11px] font-medium text-[var(--muted)] hover:bg-white/[0.05] hover:text-[var(--ink)]">Reject</button><button type="button" onClick={onAlways} className="rounded-[7px] border border-[var(--hairline-strong)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--ink)] hover:bg-white/[0.05]">Always allow</button><button type="button" onClick={onApprove} className="rounded-[7px] bg-[#d9f99d] px-2.5 py-1.5 text-[11px] font-semibold text-[#101013] hover:bg-[#e5ffb8]">Allow once</button></div> : null}
    </motion.div>
  );
}

function PlanCard({ message, onApprove, onReject }: { message: ChatMessage; onApprove: () => void; onReject: () => void }) {
  const steps = message.steps || [];
  return (
    <div className="rounded-[12px] border border-[var(--hairline)] bg-white/[0.022] p-3.5">
      <div className="flex items-center justify-between"><Badge tone="accent">plan</Badge><span className="font-mono text-[10px] text-[var(--faint)]">{steps.length} steps</span></div>
      <ol className="mt-3 space-y-1.5">{steps.map((step, index) => <li key={index} className="flex gap-2.5 text-[12.5px] leading-relaxed text-[var(--muted)]"><span className="font-mono text-[10px] tabular-nums text-[var(--faint)]">{String(index + 1).padStart(2, "0")}</span>{step}</li>)}</ol>
      {message.approval?.status === "pending" ? <div className="mt-3 flex justify-end gap-2"><button type="button" onClick={onReject} className="rounded-[7px] px-2.5 py-1.5 text-[11px] text-[var(--muted)] hover:bg-white/[0.05]">Reject</button><button type="button" onClick={onApprove} className="rounded-[7px] bg-[#d9f99d] px-2.5 py-1.5 text-[11px] font-semibold text-[#101013]">Approve plan</button></div> : null}
    </div>
  );
}

function ThinkingBlock({ message }: { message: ChatMessage }) {
  const [open, setOpen] = useState(false);
  const streaming = Boolean(message.streaming);
  return (
    <div className="max-w-[680px]">
      <button type="button" onClick={() => setOpen((value) => !value)} className="flex w-full items-center gap-2.5 rounded-[8px] py-1 text-left"><AiThinkingStates variant={streaming ? "matrix" : "steps"} label={streaming ? message.content || "Thinking…" : "Thought"} size="sm" speed={1.2} theme="dark" /><span className="font-mono text-[9.5px] text-[var(--faint)]">{message.durationMs ? `${(message.durationMs / 1000).toFixed(1)}s` : ""}</span><ChevronDown size={12} className={cx("ml-auto text-[var(--faint)] transition-transform", open && "rotate-180")} /></button>
      <AnimatePresence initial={false}>{open ? <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden"><p className="whitespace-pre-wrap border-l border-[var(--hairline)] pl-3 font-mono text-[10.5px] leading-relaxed text-[var(--faint)]">{message.content}</p></motion.div> : null}</AnimatePresence>
    </div>
  );
}

function MessageItem({ message, onOpenFile, onTts, onApproval }: { message: ChatMessage; onOpenFile: (path: string) => void; onTts: (text: string) => void; onApproval: (message: ChatMessage, decision: "approve" | "always" | "reject") => void }) {
  const reduce = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(message.content); setCopied(true); window.setTimeout(() => setCopied(false), 1400); } catch {} };
  if (message.role === "tool") return <motion.div initial={reduce ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24 }}><AgentToolCall tool={message.toolName || "tool"} args={ToolArgs(message.toolArgs)} status={message.toolStatus || "running"} durationMs={message.durationMs} result={message.toolResult} stderr={message.toolError} defaultExpanded={false} theme="dark" accent="#d9f99d" className="max-w-[760px]" /></motion.div>;
  if (message.role === "thinking") return <ThinkingBlock message={message} />;
  if (message.role === "diff") return <div className="max-w-[760px]">{message.diff ? <DiffCard diff={message.diff} approval={message.approval} onApprove={() => onApproval(message, "approve")} onReject={() => onApproval(message, "reject")} /> : <Markdown text={message.content} onOpenFile={onOpenFile} />}</div>;
  if (message.role === "approval") return <div className="max-w-[760px]"><ApprovalCard message={message} onApprove={() => onApproval(message, "approve")} onAlways={() => onApproval(message, "always")} onReject={() => onApproval(message, "reject")} /></div>;
  if (message.role === "plan") return <div className="max-w-[760px]"><PlanCard message={message} onApprove={() => onApproval(message, "approve")} onReject={() => onApproval(message, "reject")} /></div>;
  if (message.role === "crew") {
    const tone = CREW_TONE[message.name || ""] || "#c4b5fd";
    return <motion.div initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} className="max-w-[760px] border-l pl-3.5" style={{ borderColor: `${tone}55` }}><div className="mb-1.5 flex items-center gap-2"><span className="size-1.5 rounded-full" style={{ background: tone }} /><span className="font-mono text-[9.5px] uppercase tracking-[0.14em]" style={{ color: tone }}>{message.name || "Crew"}</span></div><Markdown text={message.content} onOpenFile={onOpenFile} /></motion.div>;
  }
  if (message.role === "user") return <motion.div initial={reduce ? false : { opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} className="flex max-w-[760px] flex-col items-end gap-1.5"><div className="flex items-center gap-2 font-mono text-[9.5px] uppercase tracking-[0.12em] text-[var(--faint)]"><span>You</span><span>{message.ts ? new Date(message.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</span></div><div className="max-w-[92%] whitespace-pre-wrap rounded-[13px] rounded-tr-[4px] border border-[var(--hairline)] bg-white/[0.055] px-3.5 py-2.5 text-[14px] leading-[1.6] text-[var(--ink)]">{message.content}</div>{message.attachments?.length ? <div className="flex flex-wrap justify-end gap-1.5">{message.attachments.map((name) => <Badge key={name} tone="neutral">{name}</Badge>)}</div> : null}</motion.div>;
  const error = message.role === "error";
  return (
    <motion.div initial={reduce ? false : { opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }} className="group max-w-[760px]">
      <div className="mb-1.5 flex items-center gap-2"><span className={cx("grid size-5 place-items-center rounded-full border text-[9px]", error ? "border-[#f87171]/30 bg-[#f87171]/10 text-[#f87171]" : "border-[#d9f99d]/20 bg-[#d9f99d]/10 text-[#d9f99d]")}>{error ? "!" : "◆"}</span><span className="font-mono text-[9.5px] uppercase tracking-[0.13em] text-[var(--muted)]">{message.name || "Exelyn"}</span>{message.streaming ? <span className="ex-live-dot size-1.5 rounded-full bg-[#d9f99d]" /> : null}<span className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"><IconButton label={copied ? "Copied" : "Copy message"} onClick={copy}>{copied ? <Check size={13} /> : <Copy size={13} />}</IconButton><IconButton label="Read aloud" onClick={() => onTts(message.content)}><Volume2 size={13} /></IconButton></span></div>
      <div className={cx("text-[14.5px]", error && "text-[#fca5a5]")}><Markdown text={message.content || (message.streaming ? "" : " ")} onOpenFile={onOpenFile} />{message.streaming ? <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-[#d9f99d] align-[-2px]" /> : null}</div>
    </motion.div>
  );
}

export function MessageStream({ messages, busy, onOpenFile, onTts, onApproval, onSuggestion }: { messages: ChatMessage[]; busy: boolean; onOpenFile: (path: string) => void; onTts: (text: string) => void; onApproval: (message: ChatMessage, decision: "approve" | "always" | "reject") => void; onSuggestion: (text: string) => void; }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const reduce = useReducedMotion();
  const lastCount = messages.length;
  useEffect(() => { if (!atBottom) return; const node = scroller.current; if (node) node.scrollTop = node.scrollHeight; }, [lastCount, atBottom, messages[messages.length - 1]?.content]);
  const onScroll = () => { const node = scroller.current; if (!node) return; setAtBottom(node.scrollHeight - node.scrollTop - node.clientHeight < 72); };
  const suggestions = useMemo(() => ["Explain this repository's architecture", "Find the highest-risk code path", "Draft a release checklist", "Map the UI to the backend APIs"], []);
  if (!messages.length) return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-5 py-10">
      <motion.div initial={reduce ? false : { opacity: 0, y: 10, filter: "blur(6px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }} className="w-full max-w-[680px]">
        <div className="mb-4 flex items-center gap-2"><Badge tone="accent"><Sparkles size={10} /> ready</Badge><span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-[var(--faint)]">local agent workspace</span></div>
        <h1 className="max-w-[14ch] font-display text-[clamp(2.1rem,6vw,4.2rem)] font-medium leading-[0.96] tracking-[-0.055em] text-[var(--ink)]">What are we building?</h1>
        <p className="mt-4 max-w-[48ch] text-[14px] leading-[1.7] text-[var(--muted)]">Ask for code, research, a review, or an artifact. Exelyn keeps the work in this workspace and shows every tool it runs.</p>
        <div className="mt-8 grid gap-2 sm:grid-cols-2">{suggestions.map((suggestion, index) => <motion.button key={suggestion} type="button" onClick={() => onSuggestion(suggestion)} initial={reduce ? false : { opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 + index * 0.055, duration: 0.35, ease: [0.22, 1, 0.36, 1] }} className="group flex items-center justify-between gap-3 rounded-[11px] border border-[var(--hairline)] bg-white/[0.018] px-3.5 py-3 text-left text-[12.5px] text-[var(--muted)] transition-[background-color,border-color,transform] hover:border-[var(--hairline-strong)] hover:bg-white/[0.04] hover:text-[var(--ink)] active:scale-[0.99]"><span>{suggestion}</span><span className="font-mono text-[10px] text-[var(--faint)] group-hover:text-[#d9f99d]">→</span></motion.button>)}</div>
      </motion.div>
    </div>
  );
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={scroller} onScroll={onScroll} className="ex-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-6 sm:px-8 lg:px-10"><div className="mx-auto flex w-full max-w-[900px] flex-col gap-7">{messages.map((message) => <MessageItem key={message.id} message={message} onOpenFile={onOpenFile} onTts={onTts} onApproval={onApproval} />)}{busy ? <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]"><span className="ex-live-dot size-1.5 rounded-full bg-[#d9f99d]" /> agent is working</div> : null}</div></div>
      <AnimatePresence>{!atBottom ? <motion.button type="button" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} onClick={() => { const node = scroller.current; if (node) node.scrollTo({ top: node.scrollHeight, behavior: "smooth" }); setAtBottom(true); }} className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--hairline-strong)] bg-[#17171b] px-3 py-1.5 font-mono text-[10px] text-[var(--ink)] shadow-lg"><ArrowDown size={12} /> latest</motion.button> : null}</AnimatePresence>
    </div>
  );
}
