import { ArrowDown, ArrowUp, FilePlus2, Paperclip, Slash, Square, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChatMessage, DiffPayload, Provider } from "../lib/types";
import { clockTime } from "../lib/format";
import { Avatar } from "../affectui/avatar";
import { Badge } from "../affectui/badge";
import { Button } from "../affectui/button";
import { Card, CardContent, CardHeader } from "../affectui/card";
import { ChangeSummary } from "../affectui/change-summary";
import { CodeBlock } from "../affectui/code-block";
import { DecisionInbox } from "../affectui/decision-inbox";
import { GridBackground } from "../affectui/grid-background";
import { IconButton } from "../affectui/icon-button";
import { MessageActions } from "../affectui/message-actions";
import { ProgressTracker } from "../affectui/progress-tracker";
import { TextArea } from "../affectui/text-area";
import { TextReveal } from "../affectui/text-reveal";
import { ThinkingLoader } from "../affectui/thinking-loader";
import { ToolCallCard } from "../affectui/tool-call-card";
import { Markdown } from "./Markdown";
import { ModelPicker } from "./ModelPicker";

const SUGGESTIONS = ["Map this repository", "Fix the failing tests", "Design a new page", "Explain the runtime"];
const toolStatus = (status?: ChatMessage["toolStatus"]) => status === "done" ? "success" : status === "failed" ? "error" : "running";
const parseResult = (value?: string) => { if (!value) return undefined; try { return JSON.parse(value); } catch { return value; } };

function DiffMessage({ diff, approval, onApprove, onReject }: { diff: DiffPayload; approval?: ChatMessage["approval"]; onApprove: () => void; onReject: () => void }) {
  const lines = diff.hunks.flatMap((hunk) => [{ type: " ", text: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@` }, ...hunk.lines]);
  return (
    <Card>
      <CardHeader title="Proposed change" description={approval?.status === "pending" ? "Review before applying" : "Workspace diff"} action={<Badge tone={approval?.status === "denied" ? "danger" : approval?.status === "approved" ? "success" : "warning"}>{approval?.status || "pending"}</Badge>} />
      <CardContent>
        <ChangeSummary title="Change summary" changes={[{ label: "Added", change: `+${diff.added} lines`, tone: "good" }, { label: "Removed", change: `−${diff.removed} lines`, tone: "bad" }]} />
        <div style={{ marginTop: 10 }}><CodeBlock code={lines.map((line) => `${line.type === " " ? " " : line.type}${line.text}`).join("\n")} language="text" filename="workspace.diff" maxHeight={300} /></div>
        {approval?.status === "pending" ? <div style={{ display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 10 }}><Button variant="ghost" size="sm" onClick={onReject}>Reject</Button><Button variant="primary" size="sm" onClick={onApprove}>Apply change</Button></div> : null}
      </CardContent>
    </Card>
  );
}

function ApprovalMessage({ message, onApprove, onReject }: { message: ChatMessage; onApprove: () => void; onReject: () => void }) {
  const pending = message.approval?.status === "pending";
  return (
    <Card>
      <CardHeader title="Needs your input" description={message.approval?.tool || "An action can change the workspace"} action={<Badge tone={pending ? "warning" : message.approval?.status === "denied" ? "danger" : "success"} dot>{pending ? "waiting" : message.approval?.status || "done"}</Badge>} />
      <CardContent>
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: "var(--muted)" }}>{message.content || message.approval?.description}</p>
        {pending ? <div style={{ marginTop: 10 }}><DecisionInbox decisions={[{ id: message.id, title: "Allow this action?", detail: message.approval?.description || "It may write files or run a command.", primary: "Allow once", secondary: "Reject" }]} onDecide={(_, answer) => answer === "primary" ? onApprove() : onReject()} /></div> : null}
      </CardContent>
    </Card>
  );
}

function PlanMessage({ message, onApprove, onReject }: { message: ChatMessage; onApprove: () => void; onReject: () => void }) {
  const steps = (message.steps || []).map((label, index) => ({ id: String(index), label, done: index === 0 }));
  return (
    <Card>
      <CardHeader title="Plan" description="The agent will work through these steps" action={message.approval?.status === "pending" ? <Badge tone="warning" dot>review</Badge> : <Badge tone="info">draft</Badge>} />
      <CardContent>
        <ProgressTracker title="Execution plan" steps={steps} />
        {message.approval?.status === "pending" ? <div style={{ display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 10 }}><Button variant="ghost" size="sm" onClick={onReject}>Reject</Button><Button variant="primary" size="sm" onClick={onApprove}>Approve plan</Button></div> : null}
      </CardContent>
    </Card>
  );
}

function ThinkingMessage({ message }: { message: ChatMessage }) {
  const [open, setOpen] = useState(false);
  const streaming = Boolean(message.streaming);
  return (
    <div style={{ maxWidth: 760 }}>
      <ThinkingLoader phases={[message.content || "Thinking", "Reading context", "Preparing a response"]} phase={streaming ? undefined : 0} done={!streaming} doneLabel={() => `Thought for ${Math.max(1, Math.round((message.durationMs || 1000) / 1000))}s`} size="sm" variant="pill" />
      {message.content && !streaming ? <button type="button" onClick={() => setOpen((value) => !value)} style={{ display: "block", margin: "5px 0 0 4px", border: 0, background: "none", color: "var(--faint)", fontSize: 11, cursor: "pointer" }}>{open ? "Hide reasoning" : "Show reasoning"}</button> : null}
      {open ? <p style={{ margin: "6px 0 0 4px", maxWidth: 720, whiteSpace: "pre-wrap", fontSize: 12, lineHeight: 1.6, color: "var(--faint)" }}>{message.content}</p> : null}
    </div>
  );
}

function MessageItem({ message, onOpenFile, onTts, onApproval }: { message: ChatMessage; onOpenFile: (path: string) => void; onTts: (text: string) => void; onApproval: (message: ChatMessage, decision: "approve" | "always" | "reject") => void }) {
  if (message.role === "tool") {
    return (
      <div className="message" data-role="assistant">
        <div className="message-avatar"><Avatar name="Exelyn" kind="agent" size={24} shape="square" color="#d4d4d8" working={message.toolStatus === "running"} /></div>
        <div className="message-main" style={{ maxWidth: 760 }}>
          <ToolCallCard name={message.toolName || "tool"} summary={message.toolStatus === "failed" ? "Tool call failed" : message.toolStatus === "done" ? "Tool call completed" : "Running tool"} status={toolStatus(message.toolStatus)} args={message.toolArgs} result={parseResult(message.toolResult)} error={message.toolError} duration={message.durationMs} defaultOpen={false} />
        </div>
      </div>
    );
  }
  if (message.role === "thinking") return <ThinkingMessage message={message} />;
  if (message.role === "diff") {
    return (
      <div className="message" data-role="assistant">
        <div className="message-avatar"><Avatar name="Exelyn" kind="agent" size={24} shape="square" color="#d4d4d8" /></div>
        <div className="message-main" style={{ maxWidth: 760 }}>{message.diff ? <DiffMessage diff={message.diff} approval={message.approval} onApprove={() => onApproval(message, "approve")} onReject={() => onApproval(message, "reject")} /> : <Markdown text={message.content} onOpenFile={onOpenFile} />}</div>
      </div>
    );
  }
  if (message.role === "approval") {
    return (
      <div className="message" data-role="assistant">
        <div className="message-avatar"><Avatar name="Exelyn" kind="agent" size={24} shape="square" color="#d4d4d8" /></div>
        <div className="message-main" style={{ maxWidth: 760 }}><ApprovalMessage message={message} onApprove={() => onApproval(message, "approve")} onReject={() => onApproval(message, "reject")} /></div>
      </div>
    );
  }
  if (message.role === "plan") {
    return (
      <div className="message" data-role="assistant">
        <div className="message-avatar"><Avatar name="Exelyn" kind="agent" size={24} shape="square" color="#d4d4d8" /></div>
        <div className="message-main" style={{ maxWidth: 760 }}><PlanMessage message={message} onApprove={() => onApproval(message, "approve")} onReject={() => onApproval(message, "reject")} /></div>
      </div>
    );
  }
  if (message.role === "crew") {
    return (
      <div className="message" data-role="assistant">
        <div className="message-avatar"><Avatar name={message.name || "Agent"} kind="agent" size={24} shape="square" color="#c4b5fd" /></div>
        <div className="message-main">
          <div className="message-head"><span className="message-name" style={{ color: "#c4b5fd" }}>{message.name || "Crew"}</span><Badge tone="purple" size="sm">sub-agent</Badge></div>
          <div className="message-bubble"><Markdown text={message.content} onOpenFile={onOpenFile} /></div>
        </div>
      </div>
    );
  }
  if (message.role === "user") {
    return (
      <div className="message" data-role="user">
        <div className="message-main">
          <div className="message-bubble">{message.content}</div>
          {message.attachments?.length ? <div className="attachments">{message.attachments.map((name) => <span key={name} className="attachment-chip">{name}</span>)}</div> : null}
          <div className="message-head" style={{ justifyContent: "flex-end", marginTop: 5, marginBottom: 0 }}><span className="message-time">{clockTime(message.ts)}</span></div>
        </div>
        <div className="message-avatar"><Avatar name="You" size={24} /></div>
      </div>
    );
  }
  const error = message.role === "error";
  return (
    <div className="message" data-role={error ? "error" : "assistant"}>
      <div className="message-avatar"><Avatar name="Exelyn" kind="agent" size={24} shape="square" color={error ? "#f87171" : "#d4d4d8"} working={message.streaming} /></div>
      <div className="message-main">
        <div className="message-head">
          <span className="message-name">{message.name || "Exelyn"}</span>
          {error ? <Badge tone="danger" size="sm" dot>error</Badge> : message.streaming ? <Badge tone="info" size="sm" live>working</Badge> : <Badge tone="neutral" size="sm">{clockTime(message.ts)}</Badge>}
        </div>
        <div className="message-bubble">
          <Markdown text={message.content || (message.streaming ? "" : " ")} onOpenFile={onOpenFile} />
          {message.streaming ? <span className="typing-caret" aria-hidden="true" /> : null}
        </div>
        {!error && message.content ? <div className="message-actions" data-ui-message><MessageActions text={message.content} actions={["copy", "speak"]} onSpeak={(playing) => { if (playing) onTts(message.content); }} quiet /></div> : null}
      </div>
    </div>
  );
}

function Welcome({ onSuggestion, files, providers, activeModel }: { onSuggestion: (text: string) => void; files: string[]; providers: Provider[]; activeModel: string }) {
  return (
    <GridBackground className="hero" color="rgba(255,255,255,.065)" size={44} speed={9} fade={58} direction="diagonal">
      <div className="hero-content">
        <span className="hero-kicker"><span className="dot" /> local agent runtime</span>
        <TextReveal as="h1" className="hero-title" text="What should we build?" by="word" stagger={55} duration={760} />
        <p className="hero-copy">A quiet workspace for long-running agent work. Ask for a change, inspect every tool call, and keep the context close.</p>
        <div className="hero-suggestions">{SUGGESTIONS.map((suggestion) => <Button key={suggestion} variant="secondary" size="sm" className="hero-suggestion" onClick={() => onSuggestion(suggestion)}>{suggestion}</Button>)}</div>
        <div className="hero-demo">
          <ChangeSummary title="Workspace" period="live" changes={[
            { label: "Files", change: `${files.length} visible`, tone: "neutral" },
            { label: "Providers", change: `${providers.length} available`, tone: "neutral" },
            { label: "Model", change: activeModel.split("/").pop() || "auto", tone: "neutral" },
          ]} />
        </div>
        <div className="hero-note"><Sparkles size={11} /> Local-first. Your workspace stays on this machine.</div>
      </div>
    </GridBackground>
  );
}

function Composer({ busy, files, providers, activeProvider, activeModel, onSend, onStop, onCommands, onOpenFile, onSelectModel }: {
  busy: boolean;
  files: string[];
  providers: Provider[];
  activeProvider: string;
  activeModel: string;
  onSend: (text: string, attachments: string[]) => Promise<void> | void;
  onStop: () => void;
  onCommands: () => void;
  onOpenFile: (path: string) => void;
  onSelectModel: (provider: string, model: string) => Promise<void> | void;
}) {
  const upload = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [picker, setPicker] = useState(false);
  const [error, setError] = useState("");
  const providerName = (providers.find((provider) => provider.id === activeProvider)?.name || activeProvider || "Provider").split(" ")[0];
  const modelName = activeModel === "auto" ? "auto" : (activeModel.split("/").pop() || activeModel).split("-")[0];

  const addFiles = async (list: FileList | File[]) => {
    const incoming = Array.from(list);
    if (!incoming.length) return;
    setUploading(true); setError("");
    const next = [...attachments];
    for (const file of incoming) {
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").slice(0, 80) || "attachment.txt";
      const path = `memory/uploads/${Date.now()}-${safe}`;
      const textLike = /^(text\/|application\/(json|javascript|xml|x-yaml|typescript))/i.test(file.type) || /\.(md|txt|json|js|jsx|ts|tsx|css|html|py|sh|yml|yaml|toml|rs|go|java|c|cpp|h)$/i.test(safe);
      try {
        if (textLike) { const { api } = await import("../lib/api"); await api.writeFile(path, await file.text()); next.push(path); }
        else { next.push(safe); setError("Binary files are attached by name only."); }
      } catch (err) { setError(err instanceof Error ? err.message : "Upload failed"); }
    }
    setAttachments([...new Set(next)]); setUploading(false);
  };

  const submit = async () => {
    const value = text.trim();
    if (!value || busy) return;
    await onSend(value, attachments);
    setText(""); setAttachments([]);
  };

  return (
    <div className="composer-wrap">
      <div className="composer" data-dragging={dragging || undefined} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); void addFiles(event.dataTransfer.files); }}>
        {attachments.length ? <div className="composer-attachments">{attachments.map((name) => <span key={name} className="composer-attachment"><button type="button" onClick={() => onOpenFile(name)}>{name}</button><button type="button" aria-label={`Remove ${name}`} onClick={() => setAttachments((items) => items.filter((item) => item !== name))}>×</button></span>)}</div> : null}
        <TextArea value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submit(); } }} onSubmitShortcut={() => void submit()} placeholder="Ask Exelyn to change, inspect, or explain something…" minRows={1} maxRows={8} aria-label="Message" />
        {error ? <div className="composer-error">{error}</div> : null}
        <div className="composer-bar">
          <div className="composer-tools">
            <input ref={upload} type="file" multiple hidden onChange={(event) => { if (event.target.files) void addFiles(event.target.files); event.target.value = ""; }} />
            <IconButton label="Attach file" icon={<Paperclip size={15} />} onClick={() => upload.current?.click()} />
            <IconButton label="Commands" icon={<Slash size={14} />} onClick={onCommands} />
            <IconButton label="Open a file" icon={<FilePlus2 size={14} />} onClick={() => onOpenFile(files[0] || ".")} />
          </div>
          <div className="composer-send">
            <Button variant="ghost" size="sm" className="composer-model" onClick={() => setPicker(true)} aria-label="Choose a model"><span className="model-dot" />{providerName} · {modelName}</Button>
            {busy ? <IconButton label="Stop generating" icon={<Square size={12} fill="currentColor" />} variant="secondary" onClick={onStop} /> : <IconButton label="Send message" icon={<ArrowUp size={16} strokeWidth={2.4} />} variant="primary" onClick={() => void submit()} />}
          </div>
        </div>
      </div>
      <ModelPicker open={picker} onClose={() => setPicker(false)} providers={providers} activeProvider={activeProvider} activeModel={activeModel} onSelect={onSelectModel} />
    </div>
  );
}

export function ChatView({ messages, busy, files, providers, activeProvider, activeModel, onSend, onStop, onCommands, onOpenFile, onTts, onApproval, onSuggestion, onSelectModel }: {
  messages: ChatMessage[];
  busy: boolean;
  files: string[];
  providers: Provider[];
  activeProvider: string;
  activeModel: string;
  onSend: (text: string, attachments: string[]) => Promise<void> | void;
  onStop: () => void;
  onCommands: () => void;
  onOpenFile: (path: string) => void;
  onTts: (text: string) => void;
  onApproval: (message: ChatMessage, decision: "approve" | "always" | "reject") => void;
  onSuggestion: (text: string) => void;
  onSelectModel: (provider: string, model: string) => Promise<void> | void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  useEffect(() => {
    if (!atBottom) return;
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [atBottom, messages.length, messages[messages.length - 1]?.content]);
  if (!messages.length) {
    return <div className="chat-wrap"><div className="chat-scroll"><div className="thread-empty"><Welcome onSuggestion={onSuggestion} files={files} providers={providers} activeModel={activeModel} /></div></div><Composer busy={busy} files={files} providers={providers} activeProvider={activeProvider} activeModel={activeModel} onSend={onSend} onStop={onStop} onCommands={onCommands} onOpenFile={onOpenFile} onSelectModel={onSelectModel} /></div>;
  }
  return (
    <div className="chat-wrap">
      <div className="chat-scroll ex-scroll" ref={scroller} onScroll={() => { const node = scroller.current; if (node) setAtBottom(node.scrollHeight - node.scrollTop - node.clientHeight < 80); }}>
        <div className="thread">
          {messages.map((message, index) => <MessageItem key={`${message.id}-${index}`} message={message} onOpenFile={onOpenFile} onTts={onTts} onApproval={onApproval} />)}
          {busy ? <div className="stream-state"><span className="ex-live-dot" style={{ width: 6, height: 6, borderRadius: 999, background: "#d4d4d8" }} /> Working through the next step</div> : null}
        </div>
      </div>
      {!atBottom ? <Button variant="secondary" size="sm" className="latest-btn" icon={<ArrowDown size={12} />} onClick={() => { const node = scroller.current; if (node) node.scrollTo({ top: node.scrollHeight, behavior: "smooth" }); setAtBottom(true); }}>Latest</Button> : null}
      <Composer busy={busy} files={files} providers={providers} activeProvider={activeProvider} activeModel={activeModel} onSend={onSend} onStop={onStop} onCommands={onCommands} onOpenFile={onOpenFile} onSelectModel={onSelectModel} />
    </div>
  );
}
