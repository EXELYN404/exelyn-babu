import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowDown, Check, ChevronDown, Copy, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChatMessage, DiffPayload } from "../lib/types";
import { AgentToolCall } from "./design-for-ai/agent-tool-call";
import { AiThinkingStates } from "./design-for-ai/ai-thinking-states";
import { WelcomeHero } from "./WelcomeHero";
import { Markdown, cx } from "./ui";

const CREW_TONE: Record<string, string> = { PM: "#f4f4f5", Architect: "#93c5fd", Researcher: "#c4b5fd", Builder: "#fbbf24", QA: "#f87171" };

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
    <motion.div initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} className="overflow-hidden rounded-2xl bg-white/[0.035]">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <span className="text-[11.5px] text-[var(--muted)]">{approval?.status === "pending" ? "Review changes" : "Changes"} <span className="text-[var(--faint)]">+{diff.added} −{diff.removed}</span></span>
        <button type="button" onClick={() => setOpen((value) => !value)} className="flex items-center gap-1 text-[11px] text-[var(--faint)] hover:text-[var(--ink)]">{open ? "Hide" : "Show"}<ChevronDown size={12} className={cx("transition-transform", open && "rotate-180")} /></button>
      </div>
      <AnimatePresence initial={false}>{open ? <motion.div initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} className="overflow-hidden"><div className="ex-scroll max-h-[320px] overflow-auto pb-2 font-mono text-[11.5px] leading-[1.7]">{lines.map((line, index) => { const type = String(line.type); return <div key={index} className={cx("whitespace-pre-wrap px-4", type === "+" ? "bg-[#57d68b]/[0.06] text-[#a7e9c0]" : type === "-" ? "bg-[#f87171]/[0.055] text-[#fca5a5]" : "text-[var(--muted)]")}>{type === " " ? " " : type}{line.text}</div>; })}</div></motion.div> : null}</AnimatePresence>
      {approval?.status === "pending" ? <div className="flex items-center justify-end gap-2 px-3 pb-3"><button type="button" onClick={onReject} className="rounded-lg px-3 py-1.5 text-[11.5px] text-[var(--muted)] hover:bg-white/[0.06] hover:text-[var(--ink)]">Reject</button><button type="button" onClick={onApprove} className="rounded-lg bg-[var(--ink)] px-3 py-1.5 text-[11.5px] font-medium text-[#0b0b0d] hover:opacity-90">Apply</button></div> : null}
    </motion.div>
  );
}

function ApprovalCard({ message, onApprove, onReject, onAlways }: { message: ChatMessage; onApprove: () => void; onReject: () => void; onAlways: () => void }) {
  const pending = message.approval?.status === "pending";
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl bg-white/[0.04] p-4">
      <p className="text-[13px] leading-relaxed text-[var(--ink)]">{message.content || message.approval?.description || "This action can modify your workspace."}</p>
      {pending ? <div className="mt-3 flex flex-wrap justify-end gap-2"><button type="button" onClick={onReject} className="rounded-lg px-3 py-1.5 text-[11.5px] text-[var(--muted)] hover:bg-white/[0.06] hover:text-[var(--ink)]">Reject</button><button type="button" onClick={onAlways} className="rounded-lg bg-white/[0.06] px-3 py-1.5 text-[11.5px] text-[var(--ink)] hover:bg-white/[0.1]">Always allow</button><button type="button" onClick={onApprove} className="rounded-lg bg-[var(--ink)] px-3 py-1.5 text-[11.5px] font-medium text-[#0b0b0d] hover:opacity-90">Allow once</button></div> : null}
    </motion.div>
  );
}

function PlanCard({ message, onApprove, onReject }: { message: ChatMessage; onApprove: () => void; onReject: () => void }) {
  const steps = message.steps || [];
  return (
    <div className="rounded-2xl bg-white/[0.035] p-4">
      <ol className="space-y-2">{steps.map((step, index) => <li key={index} className="flex gap-3 text-[13px] leading-relaxed text-[var(--muted)]"><span className="w-4 shrink-0 text-[11px] tabular-nums text-[var(--faint)]">{index + 1}</span>{step}</li>)}</ol>
      {message.approval?.status === "pending" ? <div className="mt-4 flex justify-end gap-2"><button type="button" onClick={onReject} className="rounded-lg px-3 py-1.5 text-[11.5px] text-[var(--muted)] hover:bg-white/[0.06]">Reject</button><button type="button" onClick={onApprove} className="rounded-lg bg-[var(--ink)] px-3 py-1.5 text-[11.5px] font-medium text-[#0b0b0d]">Approve plan</button></div> : null}
    </div>
  );
}

function ThinkingBlock({ message }: { message: ChatMessage }) {
  const [open, setOpen] = useState(false);
  const streaming = Boolean(message.streaming);
  return (
    <div className="max-w-[680px]">
      <button type="button" onClick={() => setOpen((value) => !value)} className="flex w-full items-center gap-2.5 py-1 text-left">
        <AiThinkingStates variant={streaming ? "matrix" : "steps"} label={streaming ? message.content || "Thinking…" : "Thought"} size="sm" speed={1.2} theme="dark" />
        {message.durationMs ? <span className="text-[10.5px] text-[var(--faint)]">{(message.durationMs / 1000).toFixed(1)}s</span> : null}
        <ChevronDown size={12} className={cx("ml-auto text-[var(--faint)] transition-transform", open && "rotate-180")} />
      </button>
      <AnimatePresence initial={false}>{open ? <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden"><p className="whitespace-pre-wrap py-2 pl-1 text-[12px] leading-relaxed text-[var(--faint)]">{message.content}</p></motion.div> : null}</AnimatePresence>
    </div>
  );
}

function MessageItem({ message, onOpenFile, onTts, onApproval }: { message: ChatMessage; onOpenFile: (path: string) => void; onTts: (text: string) => void; onApproval: (message: ChatMessage, decision: "approve" | "always" | "reject") => void }) {
  const reduce = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(message.content); setCopied(true); window.setTimeout(() => setCopied(false), 1400); } catch {} };

  if (message.role === "tool") return <motion.div initial={reduce ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24 }}><AgentToolCall tool={message.toolName || "tool"} args={ToolArgs(message.toolArgs)} status={message.toolStatus || "running"} durationMs={message.durationMs} result={message.toolResult} stderr={message.toolError} defaultExpanded={false} theme="dark" accent="#f4f4f5" className="max-w-[760px]" /></motion.div>;
  if (message.role === "thinking") return <ThinkingBlock message={message} />;
  if (message.role === "diff") return <div className="max-w-[760px]">{message.diff ? <DiffCard diff={message.diff} approval={message.approval} onApprove={() => onApproval(message, "approve")} onReject={() => onApproval(message, "reject")} /> : <Markdown text={message.content} onOpenFile={onOpenFile} />}</div>;
  if (message.role === "approval") return <div className="max-w-[760px]"><ApprovalCard message={message} onApprove={() => onApproval(message, "approve")} onAlways={() => onApproval(message, "always")} onReject={() => onApproval(message, "reject")} /></div>;
  if (message.role === "plan") return <div className="max-w-[760px]"><PlanCard message={message} onApprove={() => onApproval(message, "approve")} onReject={() => onApproval(message, "reject")} /></div>;
  if (message.role === "crew") {
    const tone = CREW_TONE[message.name || ""] || "#c4b5fd";
    return <motion.div initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} className="max-w-[760px]"><div className="mb-1.5 flex items-center gap-2"><span className="size-1.5 rounded-full" style={{ background: tone }} /><span className="text-[11.5px]" style={{ color: tone }}>{message.name || "Crew"}</span></div><Markdown text={message.content} onOpenFile={onOpenFile} /></motion.div>;
  }
  if (message.role === "user") return <motion.div initial={reduce ? false : { opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} className="flex flex-col items-end gap-1.5"><div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-white/[0.065] px-4 py-2.5 text-[14px] leading-[1.6] text-[var(--ink)]">{message.content}</div>{message.attachments?.length ? <div className="flex flex-wrap justify-end gap-1.5">{message.attachments.map((name) => <span key={name} className="rounded-full bg-white/[0.045] px-2.5 py-1 text-[10.5px] text-[var(--faint)]">{name}</span>)}</div> : null}</motion.div>;

  const error = message.role === "error";
  return (
    <motion.div initial={reduce ? false : { opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }} className="group max-w-[760px]">
      <div className={cx("text-[14.5px]", error && "text-[#fca5a5]")}>
        <Markdown text={message.content || (message.streaming ? "" : " ")} onOpenFile={onOpenFile} />
        {message.streaming ? <span className="ml-0.5 inline-block h-4 w-[3px] animate-pulse rounded-full bg-[var(--ink)]/70 align-[-2px]" /> : null}
      </div>
      {!error && message.content ? (
        <div className="mt-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <button type="button" onClick={copy} aria-label={copied ? "Copied" : "Copy message"} className="grid size-7 place-items-center rounded-lg text-[var(--faint)] hover:bg-white/[0.055] hover:text-[var(--ink)]">{copied ? <Check size={12} /> : <Copy size={12} />}</button>
          <button type="button" onClick={() => onTts(message.content)} aria-label="Read aloud" className="grid size-7 place-items-center rounded-lg text-[var(--faint)] hover:bg-white/[0.055] hover:text-[var(--ink)]"><Volume2 size={12} /></button>
        </div>
      ) : null}
    </motion.div>
  );
}

export function MessageStream({ messages, busy, onOpenFile, onTts, onApproval, onSuggestion }: { messages: ChatMessage[]; busy: boolean; onOpenFile: (path: string) => void; onTts: (text: string) => void; onApproval: (message: ChatMessage, decision: "approve" | "always" | "reject") => void; onSuggestion: (text: string) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const lastCount = messages.length;
  useEffect(() => { if (!atBottom) return; const node = scroller.current; if (node) node.scrollTop = node.scrollHeight; }, [lastCount, atBottom, messages[messages.length - 1]?.content]);
  const onScroll = () => { const node = scroller.current; if (!node) return; setAtBottom(node.scrollHeight - node.scrollTop - node.clientHeight < 72); };

  if (!messages.length) return <WelcomeHero onSuggestion={onSuggestion} />;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={scroller} onScroll={onScroll} className="ex-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-4 sm:px-6">
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6">
          {messages.map((message) => <MessageItem key={message.id} message={message} onOpenFile={onOpenFile} onTts={onTts} onApproval={onApproval} />)}
          {busy ? <div className="flex items-center gap-2 text-[11.5px] text-[var(--faint)]"><span className="ex-live-dot size-1.5 rounded-full bg-[var(--ink)]/60" />Working</div> : null}
        </div>
      </div>
      <AnimatePresence>{!atBottom ? <motion.button type="button" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} onClick={() => { const node = scroller.current; if (node) node.scrollTo({ top: node.scrollHeight, behavior: "smooth" }); setAtBottom(true); }} className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-[#18181c] px-3 py-1.5 text-[11px] text-[var(--ink)] shadow-lg ring-1 ring-white/[0.08]"><ArrowDown size={12} /> Latest</motion.button> : null}</AnimatePresence>
    </div>
  );
}
