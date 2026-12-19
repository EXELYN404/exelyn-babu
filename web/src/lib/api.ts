import type {
  ActivityEvent,
  ChatMessage,
  CommandInfo,
  GraphStatus,
  Provider,
  ProviderModel,
  SessionSummary,
  Telemetry,
} from "./types";

const TOKEN_KEY = "exelyn.web.token";

function initialToken(): string {
  const url = new URL(window.location.href);
  const fromUrl = url.searchParams.get("token") || "";
  if (fromUrl) {
    localStorage.setItem(TOKEN_KEY, fromUrl);
    url.searchParams.delete("token");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
  }
  return fromUrl || localStorage.getItem(TOKEN_KEY) || "";
}

let token = initialToken();

export function getToken() {
  return token;
}

export function setToken(value: string) {
  token = value.trim();
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { ...(token ? { "x-web-token": token } : {}), ...extra };
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = authHeaders({
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...(init.headers as Record<string, string> | undefined),
  });
  const response = await fetch(path, { ...init, headers });
  const text = await response.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (!response.ok) {
    const message = (data as { error?: string } | null)?.error || `HTTP ${response.status}`;
    throw new Error(message);
  }
  return data as T;
}

export const api = {
  config: () => request<Record<string, unknown> & { providers?: Provider[] }>("/api/config"),
  telemetry: () => request<Telemetry>("/api/telemetry"),
  status: () => request<Record<string, unknown>>("/api/status"),
  sessions: () => request<{ sessions: SessionSummary[] }>("/api/sessions"),
  createSession: (title = "New session") => request<{ id: string; title: string }>("/api/sessions", { method: "POST", body: JSON.stringify({ title }) }),
  session: (id: string) => request<{ id: string; title: string; messages: ChatMessage[] }>(`/api/session?id=${encodeURIComponent(id)}`),
  commands: () => request<{ commands: CommandInfo[] }>("/api/commands"),
  providers: () => request<{ providers: Provider[]; active: { provider: string; model: string } }>("/api/providers"),
  models: (id: string) => request<{ models: ProviderModel[] }>(`/api/providers/models?id=${encodeURIComponent(id)}`),
  settings: () => request<Record<string, unknown>>("/api/settings"),
  saveSettings: (body: Record<string, unknown>) => request<Record<string, unknown>>("/api/settings", { method: "POST", body: JSON.stringify(body) }),
  connectProvider: (body: Record<string, unknown>) => request<Record<string, unknown>>("/api/providers/connect", { method: "POST", body: JSON.stringify(body) }),
  activateProvider: (body: Record<string, unknown>) => request<Record<string, unknown>>("/api/providers/activate", { method: "POST", body: JSON.stringify(body) }),
  disconnectProvider: (id: string) => request<Record<string, unknown>>("/api/providers/disconnect", { method: "POST", body: JSON.stringify({ id }) }),
  graph: () => request<Record<string, unknown>>("/api/ex-graph?limit=450"),
  graphStatus: () => request<GraphStatus>("/api/ex-graph/status"),
  graphSearch: (q: string) => request<{ results: unknown[] }>(`/api/ex-graph/search?q=${encodeURIComponent(q)}`),
  files: (path = ".") => request<{ path: string; entries: { name: string; path: string; type: "file" | "dir"; size: number; mtime: number }[] }>(`/api/files?path=${encodeURIComponent(path)}`),
  file: (path: string) => request<{ path: string; content: string; size: number }>(`/api/file?path=${encodeURIComponent(path)}`),
  writeFile: (path: string, content: string) => request<Record<string, unknown>>("/api/file", { method: "POST", body: JSON.stringify({ path, content }) }),
  command: (name: string, args = "", confirm = false) => request<Record<string, unknown>>("/api/command", { method: "POST", body: JSON.stringify({ name, args, confirm }) }),
  share: (id: string) => request<{ id: string; events: unknown[] }>(`/api/share/${encodeURIComponent(id)}`),
  tts: async (text: string) => {
    const response = await fetch("/api/tts", { method: "POST", headers: authHeaders({ "Content-Type": "application/json" }), body: JSON.stringify({ text }) });
    if (!response.ok) throw new Error("TTS unavailable");
    return response.blob();
  },
};

export type StreamEvent =
  | { event: "session"; data: { id?: string; title?: string } }
  | { event: "token"; data: { text?: string } }
  | { event: "activity"; data: ActivityEvent }
  | { event: "final"; data: { ok?: boolean; text?: string; error?: string; code?: string } }
  | { event: "log"; data: { line?: string } }
  | { event: "stderr"; data: { line?: string } }
  | { event: string; data: unknown };

export async function streamMessage(
  text: string,
  options: { sessionId?: string; model?: string; intent?: string; signal?: AbortSignal; onEvent: (event: StreamEvent) => void },
) {
  const response = await fetch("/api/message", {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json", Accept: "text/event-stream" }),
    body: JSON.stringify({ text, sessionId: options.sessionId, model: options.model, intent: options.intent }),
    signal: options.signal,
  });
  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    throw new Error(detail || `HTTP ${response.status}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() || "";
    for (const frame of frames) {
      let event = "message";
      const data: string[] = [];
      for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trim());
      }
      if (!data.length) continue;
      let parsed: unknown = data.join("\n");
      try { parsed = JSON.parse(String(parsed)); } catch {}
      options.onEvent({ event, data: parsed } as StreamEvent);
    }
  }
}

export async function streamExec(command: string, options: { cwd?: string; signal?: AbortSignal; onEvent: (event: { event: string; data: unknown }) => void }) {
  const response = await fetch("/api/exec", {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json", Accept: "text/event-stream" }),
    body: JSON.stringify({ command, cwd: options.cwd || "." }),
    signal: options.signal,
  });
  if (!response.ok || !response.body) throw new Error((await response.text().catch(() => "")) || `HTTP ${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() || "";
    for (const frame of frames) {
      let event = "message";
      const data: string[] = [];
      for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trim());
      }
      if (!data.length) continue;
      let parsed: unknown = data.join("\n");
      try { parsed = JSON.parse(String(parsed)); } catch {}
      options.onEvent({ event, data: parsed });
    }
  }
}
