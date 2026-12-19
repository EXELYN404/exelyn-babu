import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Loader2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppView, ChatMessage, CommandInfo, GraphStatus, Provider, SessionSummary, Telemetry } from "./lib/types";
import { api, streamMessage } from "./lib/api";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { MessageStream } from "./components/MessageStream";
import { ComposerDock } from "./components/ComposerDock";
import { Inspector } from "./components/Inspector";
import { TelemetryView, MissionView } from "./components/Views";
import { SettingsDrawer } from "./components/SettingsDrawer";
import { ShareView } from "./components/ShareView";
import { TokenGate } from "./components/TokenGate";
import { CommandPalette, type CommandGroup } from "./components/design-for-ai/command-palette";
import { Badge, cx } from "./components/ui";

type Toast = { text: string; kind: "info" | "success" | "error" } | null;
const makeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const normalizeMessage = (message: ChatMessage): ChatMessage => ({ ...message, id: message.id || makeId(), ts: message.ts || Date.now(), content: String(message.content || "") });

function commandGroups(commands: CommandInfo[]): CommandGroup[] {
  const groups = new Map<string, CommandInfo[]>();
  for (const command of commands) {
    const list = groups.get(command.group) || [];
    list.push(command);
    groups.set(command.group, list);
  }
  return [...groups.entries()].map(([label, items]) => ({
    id: label.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    label,
    items: items.map((command) => ({ id: command.name, label: `/${command.name}`, hint: command.group, keywords: [command.description, command.usage] })),
  }));
}

function App() {
  const shareMatch = window.location.pathname.match(/^\/share\/([^/]+)\/?$/);
  if (shareMatch) return <ShareView id={decodeURIComponent(shareMatch[1])} />;

  const reduce = useReducedMotion();
  const [view, setView] = useState<AppView>("chat");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(() => window.innerWidth >= 1280);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState("");
  const [sessionQuery, setSessionQuery] = useState("");
  const [sessionsLoading, setSessionsLoading] = useState(true);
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
  const [activeFile, setActiveFile] = useState("");
  const [toast, setToast] = useState<Toast>(null);
  const [needsToken, setNeedsToken] = useState(false);
  const [bootError, setBootError] = useState("");
  const [booting, setBooting] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const booted = useRef(false);
  const toolIds = useRef(new Map<string, string>());
  const pendingCommands = useRef(new Map<string, { name: string; args: string }>());

  const showToast = useCallback((text: string, kind: "info" | "success" | "error" = "info") => {
    setToast({ text, kind });
    window.setTimeout(() => setToast((current) => current?.text === text ? null : current), 4200);
  }, []);

  const refreshProviders = useCallback(async () => {
    const data = await api.providers();
    setProviders(data.providers || []);
    setActiveProvider(data.active?.provider || "nvidia");
    setActiveModel(data.active?.model || "auto");
  }, []);

  const refreshSessions = useCallback(async (select?: string) => {
    const data = await api.sessions();
    const next = data.sessions || [];
    setSessions(next);
    const target = select || activeSession || next[0]?.id;
    if (target) {
      const session = await api.session(target);
      setActiveSession(session.id || target);
      setMessages((session.messages || []).map(normalizeMessage));
    }
    return next;
  }, [activeSession]);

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
      if (!target) {
        const created = await api.createSession("New session");
        target = created.id;
        setSessions([{ id: created.id, title: created.title, updatedAt: Date.now(), count: 0 }]);
      }
      const session = await api.session(target);
      setActiveSession(session.id || target);
      setMessages((session.messages || []).map(normalizeMessage));
      await refreshAux();
      setNeedsToken(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not load workspace";
      if (/token|401|unauthorized/i.test(message)) setNeedsToken(true);
      else setBootError(message);
    } finally {
      setSessionsLoading(false);
      setBooting(false);
    }
  }, [refreshAux]);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void boot();
  }, [boot]);

  useEffect(() => {
    const timer = window.setInterval(() => { void refreshAux(); }, 15000);
    return () => window.clearInterval(timer);
  }, [refreshAux]);

  const newSession = async () => {
    try {
      const created = await api.createSession("New session");
      setActiveSession(created.id);
      setMessages([]);
      setSessions((items) => [{ id: created.id, title: created.title, updatedAt: Date.now(), count: 0 }, ...items]);
      setMobileSidebar(false);
      setView("chat");
    } catch (error) { showToast(error instanceof Error ? error.message : "Could not create session", "error"); }
  };

  const selectSession = async (sessionId: string) => {
    try {
      const session = await api.session(sessionId);
      setActiveSession(session.id || sessionId);
      setMessages((session.messages || []).map(normalizeMessage));
      setMobileSidebar(false);
    } catch (error) { showToast(error instanceof Error ? error.message : "Could not load session", "error"); }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setPaletteOpen((value) => !value); }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") { event.preventDefault(); void newSession(); }
      if (event.key === "Escape" && busy) { abortRef.current?.abort(); setBusy(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const append = (message: ChatMessage) => setMessages((items) => [...items, normalizeMessage(message)]);
  const patch = (messageId: string, update: Partial<ChatMessage>) => setMessages((items) => items.map((item) => item.id === messageId ? { ...item, ...update } : item));

  const upsertTool = (event: { tool?: string; id?: string; step?: number; args?: string; result?: string; ok?: boolean | null; text?: string }) => {
    const key = event.id || `${event.tool || "tool"}-${event.step ?? 0}`;
    const existing = toolIds.current.get(key);
    let args: Record<string, unknown> = {};
    if (event.args) { try { args = JSON.parse(event.args); } catch { args = { value: event.args }; } }
    const status = event.ok === false ? "failed" : event.result ? "done" : "running";
    if (existing) {
      patch(existing, { toolStatus: status, toolResult: event.result, toolError: event.ok === false ? event.result || event.text : undefined, toolArgs: args });
      return;
    }
    const messageId = makeId();
    toolIds.current.set(key, messageId);
    append({ id: messageId, role: "tool", content: "", name: "tool", toolName: event.tool || "tool", toolArgs: args, toolStatus: status, toolResult: event.result, toolError: event.ok === false ? event.result || event.text : undefined, ts: Date.now() });
  };

  const runSlash = async (text: string) => {
    const match = text.match(/^\/([^\s]+)\s*(.*)$/);
    if (!match) return;
    const name = match[1];
    const args = match[2] || "";
    const command = commands.find((item) => item.name === name || item.aliases?.includes(name));
    if (!command) { showToast(`Unknown command: /${name}`, "error"); return; }
    try {
      const result = await api.command(command.name, args, false);
      if (result.kind === "body") append({ id: makeId(), role: "assistant", name: `/${command.name}`, content: String(result.text || "Command completed."), ts: Date.now() });
      else if (result.kind === "items") append({ id: makeId(), role: "assistant", name: `/${command.name}`, content: ((result.items as { label?: string; description?: string }[]) || []).map((item) => `• ${item.label}${item.description ? ` — ${item.description}` : ""}`).join("\n"), ts: Date.now() });
      else if (result.kind === "toast") showToast(String(result.text || "Command completed."), "success");
      else if (result.kind === "messages") append({ id: makeId(), role: "assistant", name: `/${command.name}`, content: ((result.messages as { content?: string }[]) || []).map((item) => item.content).filter(Boolean).join("\n\n"), ts: Date.now() });
      else append({ id: makeId(), role: "assistant", name: `/${command.name}`, content: String(result.text || result.error || "Command completed."), ts: Date.now() });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Command failed";
      if (/Konfirmasi diperlukan|confirm/i.test(message)) {
        const messageId = makeId();
        pendingCommands.current.set(messageId, { name: command.name, args });
        append({ id: messageId, role: "approval", name: command.name, content: `/${command.name} needs confirmation before it can run.`, approval: { status: "pending", tool: command.name, description: args || "This command can change the workspace." }, ts: Date.now() });
      } else showToast(message, "error");
    }
  };

  const send = async (text: string, attachments: string[]) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    if (trimmed.startsWith("/")) { await runSlash(trimmed); return; }
    const prompt = attachments.length ? `${trimmed}\n\nAttached workspace files:\n${attachments.map((path) => `- ${path}`).join("\n")}` : trimmed;
    setView((current) => current === "crew" ? "crew" : "chat");
    append({ id: makeId(), role: "user", content: trimmed, attachments, ts: Date.now() });
    const assistantId = makeId();
    append({ id: assistantId, role: "assistant", name: "Exelyn", content: "", streaming: true, ts: Date.now() });
    const thinkingId = makeId();
    const thinkingStarted = Date.now();
    append({ id: thinkingId, role: "thinking", content: "Preparing the workspace…", streaming: true, ts: thinkingStarted });
    setBusy(true);
    abortRef.current = new AbortController();
    toolIds.current.clear();
    let sawToken = false;
    let finalText = "";
    try {
      await streamMessage(prompt, {
        sessionId: activeSession, model: activeModel, signal: abortRef.current.signal,
        onEvent: (event) => {
          if (event.event === "session") {
            const data = event.data as { id?: string; title?: string };
            if (data.id) { setActiveSession(data.id); setSessions((items) => items.map((item) => item.id === data.id && data.title ? { ...item, title: data.title } : item)); }
          } else if (event.event === "token") {
            const data = event.data as { text?: string };
            if (data.text) { sawToken = true; setMessages((items) => items.map((item) => item.id === assistantId ? { ...item, content: item.content + data.text, streaming: true } : item)); }
          } else if (event.event === "activity") {
            const data = event.data as { type?: string; tool?: string; id?: string; step?: number; args?: string; result?: string; ok?: boolean | null; text?: string };
            if (data.tool) upsertTool(data);
            else if (data.text) patch(thinkingId, { content: data.text, streaming: true });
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
      patch(thinkingId, { streaming: false, durationMs: Date.now() - thinkingStarted });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Stream failed";
      if (/401|token|unauthorized/i.test(message)) setNeedsToken(true);
      patch(assistantId, { role: "error", content: message, streaming: false });
    } finally {
      setBusy(false);
      patch(assistantId, { streaming: false });
      patch(thinkingId, { streaming: false, durationMs: Date.now() - thinkingStarted });
      abortRef.current = null;
      void refreshSessions(activeSession);
      void refreshAux();
    }
  };

  const onApproval = async (message: ChatMessage, decision: "approve" | "always" | "reject") => {
    patch(message.id, { approval: { ...message.approval, status: decision === "reject" ? "denied" : "approved" } });
    if (decision !== "reject" && pendingCommands.current.has(message.id)) {
      const pending = pendingCommands.current.get(message.id)!;
      pendingCommands.current.delete(message.id);
      try { const result = await api.command(pending.name, pending.args, true); append({ id: makeId(), role: "assistant", name: `/${pending.name}`, content: String(result.text || result.output || "Command completed."), ts: Date.now() }); }
      catch (error) { showToast(error instanceof Error ? error.message : "Command failed", "error"); }
    } else showToast(decision === "reject" ? "Action rejected." : decision === "always" ? "Always-allow noted for this session." : "Action allowed.", decision === "reject" ? "info" : "success");
  };

  const onTts = async (text?: string) => {
    const source = text || [...messages].reverse().find((message) => message.role === "assistant" && message.content)?.content || "";
    if (!source.trim()) { showToast("No assistant text to read yet.", "info"); return; }
    try {
      const blob = await api.tts(source.slice(0, 1200));
      if (audioRef.current) audioRef.current.pause();
      const audio = new Audio(URL.createObjectURL(blob));
      audioRef.current = audio;
      await audio.play();
    } catch { showToast("TTS is unavailable on this machine.", "error"); }
  };

  const openFile = (path: string) => { setActiveFile(path); setInspectorOpen(true); };
  const onSelectModel = async (provider: string, model: string) => {
    try { await api.activateProvider({ id: provider, model }); setActiveProvider(provider); setActiveModel(model); await refreshProviders(); showToast(`Model: ${model}`, "success"); }
    catch (error) { showToast(error instanceof Error ? error.message : "Could not switch model", "error"); }
  };

  const groups = useMemo(() => commandGroups(commands), [commands]);
  const activeProviderInfo = providers.find((provider) => provider.id === activeProvider);
  const online = Boolean(status?.online) || Boolean(activeProviderInfo?.hasKey || activeProviderInfo?.set || activeProvider === "ollama" || activeProvider === "local");
  const mode = view === "crew" ? "Crew" : view === "mission" ? "Mission" : view === "telemetry" ? "Telemetry" : "Chat";

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[var(--canvas)] text-[var(--ink)]">
      <Sidebar open={sidebarOpen} mobileOpen={mobileSidebar} onMobileClose={() => setMobileSidebar(false)} sessions={sessions} activeSessionId={activeSession} query={sessionQuery} onQuery={setSessionQuery} onSelectSession={selectSession} onNewSession={() => void newSession()} view={view} onView={(next) => { setView(next); setMobileSidebar(false); }} onSettings={() => setSettingsOpen(true)} loading={sessionsLoading} online={online} model={activeModel} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar view={view} online={online} provider={activeProvider} model={activeModel} providers={providers} sidebarOpen={sidebarOpen} inspectorOpen={inspectorOpen} onMenu={() => { if (window.innerWidth < 1024) setMobileSidebar(true); else setSidebarOpen((value) => !value); }} onInspector={() => setInspectorOpen((value) => !value)} onSettings={() => setSettingsOpen(true)} onPalette={() => setPaletteOpen(true)} onSelectModel={onSelectModel} />
        <div className="flex min-h-0 flex-1">
          <main className="flex min-w-0 flex-1 flex-col">
            {view === "telemetry" ? <TelemetryView telemetry={telemetry} status={status} graph={graph} onRefresh={() => void refreshAux()} /> : view === "mission" ? <MissionView onRefresh={() => void refreshAux()} /> : (
              <>
                <div className="flex items-center justify-between border-b border-[var(--hairline)] px-4 py-2 sm:px-8 lg:px-10">
                  <div className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-[#d9f99d]" /><span className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--faint)]">{mode} workspace</span></div>
                  <div className="flex items-center gap-2"><Badge tone="neutral">{activeSession ? `session ${activeSession.slice(-6)}` : "new session"}</Badge><span className="hidden font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--faint)] sm:inline">{messages.length} messages</span></div>
                </div>
                <MessageStream messages={messages} busy={busy} onOpenFile={openFile} onTts={(text) => void onTts(text)} onApproval={(message, decision) => void onApproval(message, decision)} onSuggestion={(text) => void send(text, [])} />
                <ComposerDock busy={busy} commands={commands} files={workspaceFiles} onSend={send} onStop={() => { abortRef.current?.abort(); setBusy(false); }} onTts={() => void onTts()} onOpenFile={openFile} />
              </>
            )}
          </main>
          <Inspector open={inspectorOpen} onClose={() => setInspectorOpen(false)} activePath={activeFile} onOpenFile={openFile} messages={messages} />
        </div>
      </div>

      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} providers={providers} activeProvider={activeProvider} activeModel={activeModel} onRefresh={refreshProviders} />
      <AnimatePresence>{paletteOpen ? <div className="fixed inset-0 z-[70] bg-[#09090b]"><CommandPalette groups={groups} defaultOpen autoFocus placeholder="Search all 122 commands…" onSelect={(item) => { setPaletteOpen(false); void runSlash(`/${item.id}`); }} theme="dark" accent="#d9f99d" className="h-full [&>div:first-child]:hidden" /><div className="pointer-events-none absolute inset-x-0 bottom-4 text-center font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">esc to close · ↑↓ to move · enter to run</div></div> : null}</AnimatePresence>
      <AnimatePresence>{toast ? <motion.div initial={reduce ? false : { opacity: 0, y: 8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }} className={cx("fixed bottom-4 right-4 z-[90] flex max-w-[360px] items-center gap-2 rounded-[9px] border px-3 py-2.5 text-[11.5px] shadow-2xl", toast.kind === "error" ? "border-[#f87171]/25 bg-[#2a1114] text-[#fca5a5]" : toast.kind === "success" ? "border-[#6ee7b7]/20 bg-[#10231d] text-[#a7f3d0]" : "border-[var(--hairline-strong)] bg-[#17171b] text-[var(--ink)]")}><span className="size-1.5 rounded-full bg-current" />{toast.text}<button type="button" onClick={() => setToast(null)} className="ml-1 text-current/60 hover:text-current"><X size={12} /></button></motion.div> : null}</AnimatePresence>
      {needsToken ? <TokenGate error={bootError} onUnlock={async () => { await boot(); }} /> : null}
      {!needsToken && booting ? <div className="fixed inset-0 z-[75] grid place-items-center bg-[var(--canvas)]"><div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--faint)]"><Loader2 size={14} className="animate-spin text-[#d9f99d]" /> opening workspace</div></div> : null}
    </div>
  );
}

export default App;
