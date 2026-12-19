import { useMemo } from "react";
import { Clock3, GitBranch, TerminalSquare } from "lucide-react";
import { AgentStatusPill } from "./design-for-ai/agent-status-pill";
import { AgentToolCall } from "./design-for-ai/agent-tool-call";
import { AiMessageActions } from "./design-for-ai/ai-message-actions";
import { AiThinkingStates } from "./design-for-ai/ai-thinking-states";
import { InlineAlert } from "./design-for-ai/feedback-inline-alert";
import { JsonInspector } from "./design-for-ai/devtools-json-inspector";
import { MilestoneProgress } from "./design-for-ai/progress-milestones";
import { ReasoningTrace, type ReasoningStep } from "./design-for-ai/ai-reasoning-trace";
import { TabsUnderlineGlide } from "./design-for-ai/tabs-underline-glide";
import { plainParagraphs } from "../lib/blocks";
import { clockTime } from "../lib/format";
import type { ChatMessage } from "../lib/types";

type Props = {
  messages: ChatMessage[];
  busy: boolean;
  theme: "dark" | "light";
  accent: string;
  startedAt: number | null;
  finishedAt: number | null;
  trace: ReasoningStep[];
  thinkingLabel: string;
  onRegenerate: () => void;
  onStop: () => void;
  onNewThread: () => void;
  onFeedback: (value: "up" | "down" | null) => void;
};

export function RunSurface({ messages, busy, theme, accent, startedAt, finishedAt, trace, thinkingLabel, onRegenerate, onStop, onNewThread, onFeedback }: Props) {
  const tools = useMemo(() => messages.filter((message) => message.role === "tool"), [messages]);
  const lastAssistant = useMemo(() => [...messages].reverse().find((message) => message.role === "assistant" && message.content.trim()), [messages]);
  const lastUser = useMemo(() => [...messages].reverse().find((message) => message.role === "user"), [messages]);
  const versions = lastAssistant ? [{ id: lastAssistant.id, paragraphs: plainParagraphs(lastAssistant.content), meta: `Exelyn · ${clockTime(lastAssistant.ts)}` }] : [];
  const milestones = tools.map((tool, index) => ({
    id: tool.id,
    label: tool.toolName || `tool ${index + 1}`,
    detail: tool.toolStatus === "done" ? "completed" : tool.toolStatus === "failed" ? tool.toolError || "failed" : tool.toolStatus === "running" ? "running" : "queued",
  }));
  const current = tools.findIndex((tool) => tool.toolStatus === "running");
  const doneCount = tools.filter((tool) => tool.toolStatus === "done").length;
  const elapsed = startedAt ? (finishedAt || Date.now()) - startedAt : 0;

  const tracePanel = (
    <div className="space-y-4">
      {busy ? <AiThinkingStates variant="shimmer" label={thinkingLabel || "Working through the workspace…"} size="md" theme={theme} /> : null}
      {trace.length ? (
        <ReasoningTrace
          state={busy ? "thinking" : "done"}
          trace={trace}
          startedAt={startedAt || undefined}
          thoughtForMs={finishedAt && startedAt ? finishedAt - startedAt : undefined}
          answer={!busy && lastAssistant ? plainParagraphs(lastAssistant.content) : []}
          autoCollapse={false}
          showTimer
          theme={theme}
        />
      ) : (
        <InlineAlert
          title={busy ? "Waiting for the first step" : "No reasoning steps yet"}
          description={busy ? "The runtime will list each activity as it arrives." : "Start a turn to see the live activity stream."}
          tone="info"
          theme={theme}
        />
      )}
    </div>
  );

  const toolPanel = tools.length ? (
    <div className="space-y-2.5">
      {tools.map((tool, index) => (
        <AgentToolCall
          key={tool.id}
          seq={index + 1}
          tool={tool.toolName || "tool"}
          args={toFlatArgs(tool.toolArgs)}
          status={tool.toolStatus === "pending" ? "pending" : tool.toolStatus === "done" ? "done" : tool.toolStatus === "failed" ? "failed" : "running"}
          durationMs={tool.durationMs}
          result={tool.toolResult}
          stderr={tool.toolError}
          density="comfortable"
          theme={theme}
          accent={accent}
          onRetry={tool.toolStatus === "failed" ? onRegenerate : undefined}
        />
      ))}
    </div>
  ) : (
    <InlineAlert title="No tool calls in this turn" description="Tool calls appear here with arguments, duration and output." tone="info" theme={theme} />
  );

  const payload = tools.map((tool) => ({ tool: tool.toolName, args: tool.toolArgs, status: tool.toolStatus, result: tool.toolResult, error: tool.toolError }));
  const payloadPanel = <JsonInspector title="Run payload" data={(payload.length ? payload : { status: busy ? "running" : "idle" }) as never} rootLabel="run" theme={theme} />;

  return (
    <div className="run-grid">
      <div className="min-w-0 space-y-4">
        <TabsUnderlineGlide
          label="Run detail"
          items={[
            { value: "trace", label: "Trace", count: trace.length, content: tracePanel },
            { value: "tools", label: "Tool calls", count: tools.length, content: toolPanel },
            { value: "payload", label: "Payload", content: payloadPanel },
          ]}
          defaultValue="trace"
          theme={theme}
          accent={accent}
        />
        {lastAssistant ? (
          <div className="surface-card rounded-[16px] p-3">
            <AiMessageActions
              versions={versions}
              author="Exelyn"
              onRegenerate={() => { onRegenerate(); return versions[0] ?? { id: "empty", paragraphs: [""] }; }}
              onFeedback={(feedback) => onFeedback(feedback.value)}
              feedback
              alwaysVisible
              theme={theme}
              accent={accent}
            />
          </div>
        ) : null}
      </div>
      <aside className="min-w-0 space-y-3">
        <div className="surface-card rounded-[16px] p-3">
          <AgentStatusPill
            state={busy ? "running" : lastAssistant ? "done" : "idle"}
            elapsed={Boolean(startedAt)}
            since={startedAt || undefined}
            until={finishedAt || undefined}
            agent="Exelyn"
            theme={theme}
            activity={tools.slice(-4).map((tool, index) => ({
              id: tool.id,
              text: `${tool.toolName || "tool"} · ${tool.toolStatus || "queued"}`,
              time: index === tools.slice(-4).length - 1 ? "now" : clockTime(tool.ts),
              live: tool.toolStatus === "running",
            }))}
            actions={busy ? [{ label: "Stop turn", onSelect: onStop, primary: true }] : [{ label: "New thread", onSelect: onNewThread }]}
          />
          {elapsed ? <p className="mt-3 flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.12em] surface-label"><Clock3 className="size-3" aria-hidden="true" /> {(elapsed / 1000).toFixed(1)}s elapsed</p> : null}
        </div>
        {milestones.length ? <MilestoneProgress title="Tool sequence" steps={milestones} current={current >= 0 ? current : doneCount ? doneCount - 1 : 0} theme={theme} /> : null}
        <div className="surface-card rounded-[16px] p-3">
          <p className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.12em] surface-label">
            <GitBranch className="size-3" aria-hidden="true" /> active prompt
          </p>
          <p className="mt-2 line-clamp-4 text-[13px] leading-relaxed surface-copy">{lastUser?.content || "No prompt in this thread yet."}</p>
        </div>
        <div className="surface-card rounded-[16px] p-3">
          <p className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.12em] surface-label">
            <TerminalSquare className="size-3" aria-hidden="true" /> runtime
          </p>
          <p className="mt-2 text-[13px] leading-relaxed surface-copy">{busy ? "A turn is running. Tool calls stream into this rail." : "No turn is running. The rail keeps the last evidence."}</p>
        </div>
      </aside>
    </div>
  );
}

function toFlatArgs(args?: Record<string, unknown>) {
  const out: Record<string, string | number | boolean> = {};
  if (!args) return out;
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") out[key] = value;
    else out[key] = JSON.stringify(value);
  }
  return out;
}
