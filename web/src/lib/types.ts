export type SessionSummary = {
  id: string;
  title: string;
  updatedAt: string | number;
  count?: number;
};

export type ChatRole =
  | "user"
  | "assistant"
  | "thinking"
  | "tool"
  | "diff"
  | "approval"
  | "system"
  | "error"
  | "crew"
  | "plan"
  | "activity";

export type ApprovalState = {
  status: "pending" | "approved" | "denied";
  risk?: string;
  tool?: string;
  description?: string;
  diff?: DiffPayload;
  plan?: string[];
};

export type DiffHunk = {
  index: number;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: { type: "+" | "-" | " " | string; text: string }[];
};

export type DiffPayload = {
  added: number;
  removed: number;
  hunks: DiffHunk[];
  text?: string;
};

export type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
  name?: string;
  ts?: number;
  streaming?: boolean;
  durationMs?: number;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  toolStatus?: "pending" | "running" | "done" | "failed";
  toolResult?: string;
  toolError?: string;
  approval?: ApprovalState;
  diff?: DiffPayload;
  steps?: string[];
  attachments?: string[];
};

export type Provider = {
  id: string;
  name: string;
  key?: string;
  set?: boolean;
  hasKey?: boolean;
  freeTier?: boolean;
  local?: boolean;
  retired?: boolean;
  defaultModel?: string;
  oauth?: boolean;
};

export type ProviderModel = {
  id: string;
  name?: string;
  provider?: string;
  free?: boolean;
  context?: number;
  tools?: boolean;
  vision?: boolean;
  description?: string;
};

export type Telemetry = {
  cpuCores?: number;
  cpuLoad?: number;
  cpuPct?: number;
  memUsedGB?: number;
  memTotalGB?: number;
  memPct?: number;
  diskFreeGB?: number | null;
  battery?: number | null;
  uptimeSec?: number;
  platform?: string;
  node?: string;
  model?: string;
  version?: string;
};

export type GraphStatus = {
  ok?: boolean;
  files?: number;
  nodes?: number;
  edges?: number;
  stale?: boolean;
  updated_at?: string;
  label?: string;
};

export type CommandInfo = {
  name: string;
  aliases: string[];
  group: string;
  usage: string;
  description: string;
  danger?: boolean;
};

export type ActivityEvent = {
  type?: string;
  step?: number;
  id?: string;
  tool?: string;
  kind?: string;
  ok?: boolean | null;
  text?: string;
  detail?: string;
  args?: string;
  result?: string;
};

export type AppView = "chat" | "crew" | "mission" | "telemetry";
