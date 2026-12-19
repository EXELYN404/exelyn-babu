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
  const chunks = text.split(/\n{2,}/).map((chunk) => chunk.trim()).filter(Boolean);
  for (const chunk of chunks) {
    const lines = chunk.split("\n");
    if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
      blocks.push({ type: "list", items: lines.map((line) => line.replace(/^\s*[-*]\s+/, "")) });
      continue;
    }
    if (lines.every((line) => /^\s*\d+[.)]\s+/.test(line))) {
      blocks.push({ type: "list", ordered: true, items: lines.map((line) => line.replace(/^\s*\d+[.)]\s+/, "")) });
      continue;
    }
    blocks.push({ type: "p", text: chunk.replace(/\n/g, " ") });
  }
}

export function threadMessages(messages: ChatMessage[]): ThreadMessage[] {
  const out: ThreadMessage[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      const suffix = message.attachments?.length ? `\n\nAttached: ${message.attachments.join(", ")}` : "";
      out.push({ id: message.id, role: "user", text: `${message.content}${suffix}`, time: clock(message.ts) });
    } else if (message.role === "assistant" || message.role === "error") {
      const fallback = message.role === "error" ? "The turn failed." : "No response returned.";
      out.push({
        id: message.id,
        role: "assistant",
        blocks: blocksFromMarkdown(message.content.trim() ? message.content : fallback),
        time: clock(message.ts),
      });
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

function clock(ts?: number) {
  return ts ? new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
}
