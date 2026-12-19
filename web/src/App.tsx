import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, Cpu, FolderTree, MessageSquare, Settings as SettingsIcon, Terminal } from "lucide-react";
import { WorkspaceShell } from "./components/design-for-ai/layout-workspace-shell";
import { AgentStatusPill } from "./components/design-for-ai/agent-status-pill";
import { CommandPalette, type CommandGroup, type CommandItem } from "./components/design-for-ai/command-palette";
import { ThemeToggle } from "./components/design-for-ai/button-theme-toggle";
import { PressDepthButton } from "./components/design-for-ai/button-press-depth";
import { InlineAlert } from "./components/design-for-ai/feedback-inline-alert";
import { AiThinkingStates } from "./components/design-for-ai/ai-thinking-states";
import { JsonInspector } from "./components/design-for-ai/devtools-json-inspector";
import { Toaster, toast } from "./components/design-for-ai/toast-stack";
import { ThreadSurface } from "./components/ThreadSurface";
import { RunSurface } from "./components/RunSurface";
import { FilesSurface } from "./components/FilesSurface";
import { RuntimeSurface } from "./components/RuntimeSurface";
import { SettingsSurface } from "./components/SettingsSurface";
import { TokenGate } from "./components/TokenGate";
import { api, streamMessage } from "./lib/api";
import type { ActivityEvent, ChatMessage, CommandInfo, GraphStatus, Provider, SessionSummary, Telemetry } from "./lib/types";
import type { ReasoningStep } from "./components/design-for-ai/ai-reasoning-trace";

type View = "thread" | "run" | "files" | "runtime" | "settings";
type Theme = "dark" | "light";
const ACCENT = "#ff7a45";
const makeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const normalizeMessage = (message: ChatMessage): ChatMessage => ({ ...message, id: message.id || makeId(), ts: message.ts || Date.now(), content: String(message.content || "") });

export default function App() {
  const shareId = window.location.pathname.match(/^\/share\/([^/]+)\/?$/)?.[1];
  if (shareId) return <SharePage id={decodeURIComponent(shareId)} />;

  const [theme, setThemeState] = useState<Theme>(() => (localStorage.getItem("exelyn.theme") === "light" ? "light" : "dark"));
  const [view, setView] = useState<View>("thread");
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [commands, setCommands] = useState<CommandInfo[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [activeProvider, setActiveProvider] = useState("nvidia");
  const [activeModel, setActiveModel] = useState("auto");
  const [status, setStatus] = useState<Record<string, unknown>>({});
  const [telemetry, setTelemetry] = useState<Telemetry>();
  const [graph, setGraph] = useState<GraphStatus>();
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState("");
  const [needsToken, setNeedsToken] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [finishedAt, setFinishedAt] = useState<number | null>(null);
  const [thinkingLabel, setThinkingLabel] = useState("Reading the workspace…");
  const [trace, setTrace] = useState<ReasoningStep[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const booted = useRef(false);
  const toolIds = useRef(new Map<string, string>());

  const setTheme = useCallback((next: Theme) => { setThemeState(next); localStorage.setItem("exelyn.theme", next); }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; }, [theme]);

  const refreshProviders = useCallback(async () => {
    const data = await api.providers();
    setProviders(data.providers || []);
    setActiveProvider(data.active?.provider || "nvidia");
    setActiveModel(data.active?.model || "auto");
  }, []);

  const refreshAux = useCallback(async () => {
    const [telemetryResult, statusResult, graphResult] = await Promise.allSettled([api.telemetry(), api.status(), api.graphStatus()]);
    if (telemetryResult.status === "fulfilled") setTelemetry(telemetryResult.value);
    if (statusResult.status === "fulfilled") setStatus(statusResult.value);
    if (graphResult.status === "fulfilled") setGraph(graphResult.value);
  }, []);

  const boot = useCallback(async () => {
    setBootError("");
    try {
      const [sessionData, commandData, providerData, fileData] = await Promise.all([api.sessions(), api.commands(), api.providers(), api.files(".")]);
      setCommands(commandData.commands || []);
      setProviders(providerData.providers || []);
      setActiveProvider(providerData.active?.provider || "nvidia");
      setActiveModel(providerData.active?.model || "auto");
      setWorkspaceFiles((fileData.entries || []).map((entry) => entry.name));
      const list = sessionData.sessions || [];
      setSessions(list);
      let target = list[0]?.id;
      if (!target) { const created = await api.createSession("New thread"); target = created.id; setSessions([{ id: created.id, title: created.title, updatedAt: Date.now(), count: 0 }]); }
      const session = await api.session(target);
      setActiveSession(session.id || target);
      setMessages((session.messages || []).map(normalizeMessage));
      await refreshAux();
      setNeedsToken(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not load the workspace";
      if (/token|401|unauthorized/i.test(message)) setNeedsToken(true);
      else setBootError(message);
    } finally { setBooting(false); }
  }, [refreshAux]);

  useEffect(() => { if (booted.current) return; booted.current = true; void boot(); }, [boot]);
  useEffect(() => { const timer = window.setInterval(() => { void refreshAux(); }, 15000); return () => window.clearInterval(timer); }, [refreshAux]);

  const newSession = useCallback(async () => {
    try {
      const created = await api.createSession("New thread");
      setActiveSession(created.id);
      setMessages([]);
      setTrace([]);
      setStartedAt(null);
      setFinishedAt(null);
      setThinkingLabel("Reading the workspace…");
      setSessions((items) => [{ id: created.id, title: created.title, updatedAt: Date.now(), count: 0 }, ...items]);
      setView("thread");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not create a thread"); }
  }, []);

  const selectSession = useCallback(async (sessionId: string) => {
    try {
      const session = await api.session(sessionId);
      setActiveSession(session.id || sessionId);
      setMessages((session.messages || []).map(normalizeMessage));
      setTrace([]);
      setStartedAt(null);
      setFinishedAt(null);
      setView("thread");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not load the thread"); }
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") { event.preventDefault(); void newSession(); }
      if (event.key === "Escape" && busy) { event.preventDefault(); abortRef.current?.abort(); setBusy(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, newSession]);

  const append = (message: ChatMessage) => setMessages((items) => [...items, normalizeMessage(message)]);
  const patch = (messageId: string, update: Partial<ChatMessage>) => setMessages((items) => items.map((item) => item.id === messageId ? { ...item, ...update } : item));

  const addTrace = (summary: string, detail: string, at: number) => {
    setTrace((items) => {
      if (items[items.length - 1]?.summary === summary) return items;
      return [...items, { summary, detail, atMs: Math.max(0, at) }];
    });
  };

  const upsertTool = (event: ActivityEvent) => {
    const key = event.id || `${event.tool || "tool"}-${event.step ?? 0}`;
    const existing = toolIds.current.get(key);
    let args: Record<string, unknown> = {};
    if (event.args) { try { args = JSON.parse(event.args); } catch { args = { value: event.args }; } }
    const toolStatus: ChatMessage["toolStatus"] = event.ok === false ? "failed" : event.result ? "done" : "running";
    const now = Date.now();
    if (existing) {
      patch(existing, { toolStatus, toolResult: event.result, toolError: event.ok === false ? event.result || event.text : undefined, toolArgs: args, durationMs: now - (messages.find((m) => m.id === existing)?.ts || now) });
      addTrace(`${event.tool || "tool"} · ${toolStatus}`, event.result || event.text || event.args || "", now - (startedAt || now));
      return;
    }
    const messageId = makeId();
    toolIds.current.set(key, messageId);
    append({ id: messageId, role: "tool", content: "", name: "tool", toolName: event.tool || "tool", toolArgs: args, toolStatus, toolResult: event.result, toolError: event.ok === false ? event.result || event.text : undefined, ts: now });
    setThinkingLabel(event.tool ? `${event.tool}…` : "Running a tool…");
    addTrace(`${event.tool || "tool"} · ${toolStatus}`, event.args || event.result || "", 0);
  };

  const runSlash = async (text: string) => {
    const match = text.match(/^\/([^\s]+)\s*(.*)$/);
    if (!match) return;
    const name = match[1];
    const args = match[2] || "";
    const command = commands.find((item) => item.name === name || item.aliases?.includes(name));
    if (!command) { toast.error(`Unknown command: /${name}`); return; }
    try {
      const result = await api.command(command.name, args, false);
      if (result.kind === "body") append({ id: makeId(), role: "assistant", name: `/${command.name}`, content: String(result.text || "Command completed."), ts: Date.now() });
      else if (result.kind === "items") append({ id: makeId(), role: "assistant", name: `/${command.name}`, content: ((result.items as { label?: string; description?: string }[]) || []).map((item) => `• ${item.label}${item.description ? ` — ${item.description}` : ""}`).join("\n"), ts: Date.now() });
      else if (result.kind === "toast") toast.success(String(result.text || "Command completed."));
      else if (result.kind === "messages") append({ id: makeId(), role: "assistant", name: `/${command.name}`, content: ((result.messages as { content?: string }[]) || []).map((item) => item.content).filter(Boolean).join("\n\n"), ts: Date.now() });
      else append({ id: makeId(), role: "assistant", name: `/${command.name}`, content: String(result.text || result.error || "Command completed."), ts: Date.now() });
    } catch (error) { toast.error(error instanceof Error ? error.message : "Command failed"); }
  };

  const send = useCallback(async (text: string, options: { reuse?: boolean } = {}) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    if (trimmed.startsWith("/")) {
      if (!options.reuse) append({ id: makeId(), role: "user", content: trimmed, ts: Date.now() });
      await runSlash(trimmed);
      return;
    }
    if (!options.reuse) append({ id: makeId(), role: "user", content: trimmed, ts: Date.now() });
    const assistantId = makeId();
    append({ id: assistantId, role: "assistant", name: "Exelyn", content: "", streaming: true, ts: Date.now() });
    const runStart = Date.now();
    setStartedAt(runStart);
    setFinishedAt(null);
    setTrace([]);
    setThinkingLabel("Reading the request…");
    setBusy(true);
    abortRef.current = new AbortController();
    toolIds.current.clear();
    let sawToken = false;
    let finalText = "";
    try {
      await streamMessage(trimmed, {
        sessionId: activeSession, model: activeModel, signal: abortRef.current.signal,
        onEvent: (event) => {
          if (event.event === "session") {
            const data = event.data as { id?: string; title?: string };
            if (data.id) { setActiveSession(data.id); setSessions((items) => items.map((item) => item.id === data.id && data.title ? { ...item, title: data.title } : item)); }
          } else if (event.event === "token") {
            const data = event.data as { text?: string };
            if (data.text) { sawToken = true; setThinkingLabel("Writing the reply…"); setMessages((items) => items.map((item) => item.id === assistantId ? { ...item, content: item.content + data.text, streaming: true } : item)); }
          } else if (event.event === "activity") {
            const data = event.data as ActivityEvent;
            if (data.tool) upsertTool(data);
            else if (data.text) { setThinkingLabel(data.text); addTrace(data.text, data.text, Date.now() - runStart); }
          } else if (event.event === "final") {
            const data = event.data as { ok?: boolean; text?: string; error?: string };
            if (data.text) finalText = data.text;
            if (data.ok === false) patch(assistantId, { role: "error", content: data.error || data.text || "The turn failed.", streaming: false });
            else if (data.text && !sawToken) patch(assistantId, { content: data.text, streaming: false });
            else patch(assistantId, { streaming: false });
          }
        },
      });
      if (finalText && !sawToken) patch(assistantId, { content: finalText, streaming: false });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The turn failed";
      if (/401|token|unauthorized/i.test(message)) setNeedsToken(true);
      toast.error(message || "The turn failed.");
      patch(assistantId, { role: "error", content: message || "The turn failed.", streaming: false });
    } finally {
      setBusy(false);
      setFinishedAt(Date.now());
      patch(assistantId, { streaming: false });
      abortRef.current = null;
      void api.sessions().then((data) => setSessions(data.sessions || [])).catch(() => undefined);
      void refreshAux();
    }
  }, [activeModel, activeSession, busy, commands, refreshAux]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    setBusy(false);
    setFinishedAt(Date.now());
    setMessages((items) => items.map((message) => message.streaming ? { ...message, streaming: false, content: message.content || "Stopped." } : message));
  }, []);

  const regenerate = useCallback(() => {
    const lastUser = [...messages].reverse().find((message) => message.role === "user");
    if (lastUser) void send(lastUser.content, { reuse: true });
  }, [messages, send]);

  const online = Boolean(status?.online) || Boolean(providers.find((provider) => provider.id === activeProvider)?.hasKey || providers.find((provider) => provider.id === activeProvider)?.set || activeProvider === "ollama" || activeProvider === "local");
  const sessionTitle = sessions.find((session) => session.id === activeSession)?.title || "Thread";
  const tools = useMemo(() => messages.filter((message) => message.role === "tool"), [messages]);
  const title = view === "thread" ? sessionTitle : view === "run" ? "Run rail" : view === "files" ? "Workspace files" : view === "runtime" ? "Runtime" : "Settings";
  const subtitle = `${messages.length} messages · ${tools.length} tool calls · ${activeProvider} / ${activeModel}`;
  const openPalette = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));

  const commandGroups = useMemo<CommandGroup[]>(() => {
    const sessionItems: CommandItem[] = sessions.slice(0, 8).map((session) => ({ id: `session:${session.id}`, label: session.title || session.id, hint: session.count ? `${session.count} messages` : "empty", icon: MessageSquare }));
    const viewItems: CommandItem[] = [
      { id: "view:thread", label: "Open thread", shortcut: ["G", "T"], icon: MessageSquare },
      { id: "view:run", label: "Open run rail", shortcut: ["G", "R"], icon: Activity },
      { id: "view:files", label: "Open files", icon: FolderTree },
      { id: "view:runtime", label: "Open runtime", icon: Cpu },
      { id: "view:settings", label: "Open settings", icon: SettingsIcon },
      { id: "action:new", label: "New thread", shortcut: ["⌘", "N"], icon: MessageSquare },
    ];
    const commandItems: CommandItem[] = commands.slice(0, 14).map((command) => ({ id: `command:${command.name}`, label: `/${command.name}`, hint: command.description, icon: Terminal }));
    return [{ id: "sessions", label: "Threads", items: sessionItems }, { id: "workspace", label: "Workspace", items: viewItems }, { id: "commands", label: "Commands", items: commandItems }];
  }, [commands, sessions]);

  const onCommand = (item: CommandItem) => {
    if (item.id.startsWith("session:")) void selectSession(item.id.slice(8));
    else if (item.id.startsWith("view:")) setView(item.id.slice(5) as View);
    else if (item.id === "action:new") void newSession();
    else if (item.id.startsWith("command:")) {
      const name = item.id.slice(8);
      setView("thread");
      append({ id: makeId(), role: "user", content: `/${name}`, ts: Date.now() });
      void runSlash(`/${name}`);
    }
  };

  if (needsToken) return <TokenGate error={bootError} theme={theme} accent={ACCENT} onUnlock={boot} />;
  if (booting) return <main className="token-stage"><AiThinkingStates label="Opening the local workspace…" reserve={["Opening the local workspace…", "Reading sessions…", "Loading providers…"]} size="md" theme="dark" /></main>;
  if (bootError) return <main className="token-stage"><div className="w-full max-w-[560px]"><InlineAlert title="Workspace unavailable" description={bootError} tone="warning" actionLabel="Retry" onAction={() => void boot()} theme={theme} /></div></main>;

  return (
    <div className="app-frame">
      <WorkspaceShell
        brand="Exelyn"
        eyebrow="Agent workspace"
        title={title}
        subtitle={subtitle}
        links={[
          { id: "thread", label: "Thread", href: "#thread", icon: <MessageSquare className="size-4" />, badge: messages.length || undefined },
          { id: "run", label: "Run", href: "#run", icon: <Activity className="size-4" />, badge: tools.length || undefined },
          { id: "files", label: "Files", href: "#files", icon: <FolderTree className="size-4" />, badge: workspaceFiles.length || undefined },
          { id: "runtime", label: "Runtime", href: "#runtime", icon: <Cpu className="size-4" />, badge: online ? "on" : "off" },
          { id: "settings", label: "Settings", href: "#settings", icon: <SettingsIcon className="size-4" /> },
        ]}
        activeId={view}
        onNavigate={(id) => setView(id as View)}
        navLabel="Workspace"
        theme={theme}
        accent={ACCENT}
        className="h-dvh md:h-[calc(100dvh-24px)]"
        contentClassName={view === "thread" ? "shell-flush" : ""}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <PressDepthButton label="Threads" variant="ghost" size="sm" theme={theme} onPress={() => { openPalette(); }} />
            <AgentStatusPill
              state={busy ? "running" : "idle"}
              label={busy ? undefined : online ? "Ready" : "Offline"}
              elapsed={Boolean(startedAt)}
              since={startedAt || undefined}
              until={finishedAt || undefined}
              agent="Exelyn"
              theme={theme}
              activity={tools.slice(-4).map((tool, index) => ({ id: tool.id, text: `${tool.toolName || "tool"} · ${tool.toolStatus || "queued"}`, time: index === tools.slice(-4).length - 1 ? "now" : "", live: tool.toolStatus === "running" }))}
              actions={busy ? [{ label: "Stop turn", onSelect: stop, primary: true }] : [{ label: "New thread", onSelect: () => void newSession() }]}
            />
            <ThemeToggle mode={theme} onModeChange={(mode) => { if (mode !== "system") setTheme(mode); }} variant="icon" surface={theme} />
          </div>
        }
        railFooter={
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--ws-faint)]">active model</p>
            <p className="mt-1 truncate text-[12px] text-[var(--ws-ink)]">{activeModel}</p>
            <p className="mt-0.5 truncate font-mono text-[10px] text-[var(--ws-muted)]">{activeProvider}</p>
          </div>
        }
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[10.5px] uppercase tracking-[0.12em]">{online ? "runtime online" : "runtime offline"} · {graph?.files ?? 0} files indexed</span>
            <span className="font-mono text-[10.5px] text-[var(--ws-faint)]">⌘K threads & commands</span>
          </div>
        }
      >
        {view === "thread" ? (
          <ThreadSurface messages={messages} busy={busy} title={sessionTitle} subtitle={subtitle} model={`${activeProvider} · ${activeModel}`} theme={theme} accent={ACCENT} onSend={(text, files) => void send(files?.length ? `${text}\n\nAttached: ${files.join(", ")}` : text)} onStop={stop} onNewThread={() => void newSession()} />
        ) : view === "run" ? (
          <RunSurface messages={messages} busy={busy} theme={theme} accent={ACCENT} startedAt={startedAt} finishedAt={finishedAt} trace={trace} thinkingLabel={thinkingLabel} onRegenerate={regenerate} onStop={stop} onNewThread={() => void newSession()} onFeedback={(value) => { if (value) toast.success(value === "up" ? "Marked as useful." : "Feedback noted."); }} />
        ) : view === "files" ? (
          <FilesSurface theme={theme} />
        ) : view === "runtime" ? (
          <RuntimeSurface telemetry={telemetry} status={status} graph={graph} online={online} theme={theme} accent={ACCENT} onRefresh={() => void refreshAux()} />
        ) : (
          <SettingsSurface providers={providers} activeProvider={activeProvider} activeModel={activeModel} theme={theme} accent={ACCENT} onRefresh={async () => { await refreshProviders(); await refreshAux(); }} onTheme={setTheme} />
        )}
      </WorkspaceShell>
      <div className="command-host">
        <CommandPalette hideTrigger defaultOpen={false} groups={commandGroups} onSelect={onCommand} theme={theme} accent={ACCENT} placeholder="Search threads, commands, or views…" />
      </div>
      <Toaster theme={theme} accent={ACCENT} />
    </div>
  );
}

function SharePage({ id }: { id: string }) {
  const [data, setData] = useState<{ id: string; events: unknown[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api.share(id).then(setData).catch((err: Error) => setError(err.message)); }, [id]);
  return (
    <main className="min-h-dvh bg-[#070708] p-6 text-white">
      <div className="mx-auto max-w-[980px] space-y-4">
        <p className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-white/40">shared thread</p>
        <h1 className="font-display text-[clamp(2rem,4vw,3.5rem)] font-semibold tracking-[-0.05em]">{id}</h1>
        {error ? <InlineAlert title="Share unavailable" description={error} tone="warning" theme="dark" /> : null}
        {data ? <JsonInspector title="Thread events" data={data.events as never} rootLabel="events" theme="dark" /> : !error ? <AiThinkingStates label="Reading the shared trace…" size="md" theme="dark" /> : null}
      </div>
    </main>
  );
}
