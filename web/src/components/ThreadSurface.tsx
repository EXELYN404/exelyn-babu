import { useMemo } from "react";
import { ChatThread } from "./design-for-ai/chat-thread";
import { threadMessages } from "../lib/blocks";
import type { ChatMessage } from "../lib/types";

type Props = {
  messages: ChatMessage[];
  busy: boolean;
  title: string;
  subtitle: string;
  model: string;
  theme: "dark" | "light";
  accent: string;
  onSend: (text: string, files?: string[]) => void;
  onStop: () => void;
  onNewThread: () => void;
};

export function ThreadSurface({ messages, busy, title, subtitle, model, theme, accent, onSend, onStop, onNewThread }: Props) {
  const thread = useMemo(() => threadMessages(messages), [messages]);
  return (
    <div className="h-full min-h-0">
      <ChatThread
        external
        busy={busy}
        messages={thread}
        streamLast={false}
        title={title}
        subtitle={subtitle}
        assistantName="Exelyn"
        model={model}
        placeholder="Ask Exelyn to inspect, change, or explain the workspace…"
        accent={accent}
        theme={theme}
        onSend={onSend}
        onStop={onStop}
        onNewThread={onNewThread}
        hideHeader
        className="h-full"
      />
    </div>
  );
}
