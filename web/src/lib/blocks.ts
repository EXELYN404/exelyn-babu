import type { ChatMessage } from "./types";
import type { ChatBlock, ChatMessage as ThreadMessage, ChatSource } from "../components/design-for-ai/chat-thread";

export function blocksFromMarkdown(content: string): ChatBlock[] {
  const text = content.replace(/\r\n/g, "\n").trim();
  if (!text) return [];
  const blocks: ChatBlock[] = [];
  const fence = /```([^\n`]*)\n?([\s\S]*?)```/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(text))) {
    pushText(blocks, text.slice(cursor, match.index));
    blocks.push({
      type: "code",
      lang: (match[1] || "text").trim() || "text",
      code: match[2].replace(/\n$/, ""),
    });
    cursor = match.index + match[0].length;
  }
  pushText(blocks, text.slice(cursor));
  return blocks;
}

function pushText(blocks: ChatBlock[], raw: string) {
  const text = raw.trim();
  if (!text) return;
  const lines = text.split("\n");
  let paragraph: string[] = [];
  const flush = () => {
    if (!paragraph.length) return;
    blocks.push({ type: "p", text: paragraph.join(" ") });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      flush();
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flush();
      blocks.push({ type: "heading", level: heading[1].length as 1 | 2 | 3, text: heading[2] });
      continue;
    }
    if (/^>\s?/.test(line)) {
      flush();
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quote.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      i -= 1;
      blocks.push({ type: "quote", text: quote.join(" ") });
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      flush();
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      i -= 1;
      blocks.push({ type: "list", items });
      continue;
    }
    if (/^\d+[.)]\s+/.test(line)) {
      flush();
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ""));
        i += 1;
      }
      i -= 1;
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }
    paragraph.push(line);
  }
  flush();
}

export function threadMessages(messages: ChatMessage[]): ThreadMessage[] {
  const out: ThreadMessage[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      out.push({ id: message.id, role: "user", text: message.content, attachments: message.attachments, time: clock(message.ts) });
    } else if (message.role === "assistant" || message.role === "error") {
      const empty = !message.content.trim();
      out.push({
        id: message.id,
        role: "assistant",
        blocks: empty
          ? [{ type: "notice", text: message.role === "error" ? "The turn failed before it returned an answer." : "No response returned.", tone: message.role === "error" ? "error" : "empty" }]
          : blocksFromMarkdown(message.content),
        reasoning: message.steps?.length
          ? message.steps.map((step) => ({ summary: step.split(/[.:]/)[0].trim().slice(0, 90) || step.slice(0, 90), detail: step }))
          : empty
            ? undefined
            : [{ summary: "Response ready", detail: "The answer was assembled and rendered in the workspace." }],
        time: clock(message.ts),
      });
    } else if (message.role === "tool") {
      const toolBlock: ChatBlock = {
        type: "tool",
        name: message.toolName || message.name || "tool",
        status: message.toolStatus ?? "done",
        detail: message.toolError || message.toolResult || (message.toolArgs ? JSON.stringify(message.toolArgs, null, 2) : undefined),
        args: message.toolArgs ? flatArgs(message.toolArgs) : undefined,
        result: message.toolResult,
        error: message.toolError,
        durationMs: message.durationMs,
      };
      const previous = out[out.length - 1];
      if (previous && previous.role === "assistant") previous.blocks.push(toolBlock);
      else out.push({ id: message.id, role: "assistant", blocks: [toolBlock], time: clock(message.ts) });
    }
  }
  return out;
}

export function plainParagraphs(content: string): string[] {
  return content.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
}

export function sourcesFromMessages(messages: ChatMessage[]): ChatSource[] {
  const sources: ChatSource[] = [];
  for (const message of messages) {
    if (message.role !== "tool" || !message.toolResult) continue;
    try {
      const parsed = JSON.parse(message.toolResult) as { url?: string; title?: string; path?: string };
      if (parsed.url) sources.push({ title: parsed.title || parsed.url, domain: new URL(parsed.url).hostname, href: parsed.url });
    } catch { /* non-JSON tool output is not a citation */ }
  }
  return sources;
}

function flatArgs(args: Record<string, unknown>): Record<string, string | number | boolean> {
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => [
      key,
      typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : JSON.stringify(value),
    ]),
  );
}

function clock(ts?: number) {
  return ts ? new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
}
