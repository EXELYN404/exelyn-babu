import { Loader2 } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppView, ChatMessage, CommandInfo, GraphStatus, Provider, SessionSummary, Telemetry } from "./lib/types";
import { api, streamMessage } from "./lib/api";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { ChatView } from "./components/ChatView";
const Inspector = lazy(() => import("./components/Inspector").then((module) => ({ default: module.Inspector })));
const TelemetryView = lazy(() => import("./components/Views").then((module) => ({ default: module.TelemetryView })));
const CrewView = lazy(() => import("./components/Views").then((module) => ({ default: module.CrewView })));
const SettingsDialog = lazy(() => import("./components/SettingsDialog").then((module) => ({ default: module.SettingsDialog })));
const ShareView = lazy(() => import("./components/ShareView").then((module) => ({ default: module.ShareView })));
const TokenGate = lazy(() => import("./components/TokenGate").then((module) => ({ default: module.TokenGate })));
const CommandDialog = lazy(() => import("./components/CommandDialog").then((module) => ({ default: module.CommandDialog })));
import { NotificationStack, type Notice } from "./affectui/notification-stack";

type Toast = { id: string; text: string; kind: "info" | "success" | "error" } | null;
const makeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const normalizeMessage = (message: ChatMessage): ChatMessage => ({ ...message, id: message.id || makeId(), ts: message.ts || Date.now(), content: String(message.content || "") });

function App() {
  const shareMatch = window.location.pathname.match(/^\/share\/([^/]+)\/?$/);
  if (shareMatch) return <Suspense fallback={null}><ShareView id={decodeURIComponent(shareMatch[1])} /></Suspense>;

  const [view, setView] = useState<AppView>("chat");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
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
    const next = { id: makeId(), text, kind };
    setToast(next);
    window.setTimeout(() => setToast((current) => current?.id === next.id ? null : current), 4200);
  }, []);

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
      setMessages((items) => items.filter((item) => item.id !== thinkingId));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Stream failed";
      if (/401|token|unauthorized/i.test(message)) setNeedsToken(true);
      showToast(message || "The turn failed.", "error");
      setMessages((items) => items.filter((item) => item.id !== thinkingId));
      patch(assistantId, { role: "error", content: message || "The turn failed.", streaming: false });
    } finally {
      setBusy(false);
      patch(assistantId, { streaming: false });
      abortRef.current = null;
      void api.sessions().then((data) => setSessions(data.sessions || [])).catch(() => undefined);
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
  const share = async () => {
    if (!activeSession) { showToast("Start a chat first.", "info"); return; }
    const url = `${window.location.origin}/share/${activeSession}`;
    try { await navigator.clipboard.writeText(url); showToast("Share link copied.", "success"); }
    catch { showToast(url, "info"); }
  };

  const online = Boolean(status?.online) || Boolean(providers.find((provider) => provider.id === activeProvider)?.hasKey || providers.find((provider) => provider.id === activeProvider)?.set || activeProvider === "ollama" || activeProvider === "local");
  const notices = useMemo<Notice[]>(() => toast ? [{ id: toast.id, badge: toast.kind === "error" ? "error" : toast.kind === "success" ? "done" : "notice", title: toast.kind === "error" ? "Something went wrong" : toast.kind === "success" ? "Done" : "Workspace", text: toast.text, pattern: "grid" }] : [], [toast]);

  return (
    <div className="app-shell">
      {mobileSidebar ? <button type="button" className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setMobileSidebar(false)} /> : null}
      <Sidebar sessions={sessions} activeSessionId={activeSession} query={sessionQuery} onQuery={setSessionQuery} onSelectSession={(id) => void selectSession(id)} onNewSession={() => void newSession()} view={view} onView={(next) => { setView(next); setMobileSidebar(false); }} onSettings={() => setSettingsOpen(true)} onToggle={() => setSidebarOpen((value) => !value)} loading={sessionsLoading} online={online} open={sidebarOpen} mobileOpen={mobileSidebar} onMobileClose={() => setMobileSidebar(false)} />
      <div className="app-main">
        <TopBar view={view} online={online} inspectorOpen={inspectorOpen} onMenu={() => { if (window.innerWidth < 900) setMobileSidebar(true); else setSidebarOpen((value) => !value); }} onInspector={() => setInspectorOpen((value) => !value)} onShare={() => void share()} onSettings={() => setSettingsOpen(true)} onCommands={() => setPaletteOpen(true)} />
        <div className="app-content">
          <main className="app-canvas">
            {view === "telemetry" ? <Suspense fallback={null}><TelemetryView telemetry={telemetry} status={status} graph={graph} onRefresh={() => void refreshAux()} /></Suspense> : view === "crew" ? <Suspense fallback={null}><CrewView status={status} /></Suspense> : (
              <ChatView messages={messages} busy={busy} files={workspaceFiles} providers={providers} activeProvider={activeProvider} activeModel={activeModel} onSend={send} onStop={() => { abortRef.current?.abort(); setBusy(false); }} onCommands={() => setPaletteOpen(true)} onOpenFile={openFile} onTts={(text) => void onTts(text)} onApproval={(message, decision) => void onApproval(message, decision)} onSuggestion={(text) => void send(text, [])} onSelectModel={onSelectModel} />
            )}
          </main>
          <Suspense fallback={null}><Inspector open={inspectorOpen} onClose={() => setInspectorOpen(false)} activePath={activeFile} onOpenFile={openFile} messages={messages} /></Suspense>
        </div>
      </div>
      <Suspense fallback={null}><SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} providers={providers} activeProvider={activeProvider} activeModel={activeModel} onRefresh={refreshProviders} /></Suspense>
      <Suspense fallback={null}><CommandDialog open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} onSelect={(name) => { setPaletteOpen(false); void runSlash(`/${name}`); }} /></Suspense>
      <div className="toast-layer"><NotificationStack notices={notices} onDismiss={() => setToast(null)} /></div>
      {needsToken ? <Suspense fallback={null}><TokenGate error={bootError} onUnlock={async () => { await boot(); }} /></Suspense> : null}
      {!needsToken && booting ? <div className="boot"><div className="boot-inner"><Loader2 size={14} className="ex-live-dot" /> Opening workspace</div></div> : null}
    </div>
  );
}

export default App;
