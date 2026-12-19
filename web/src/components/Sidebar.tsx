import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Activity, ChevronRight, LayoutDashboard, MessageSquare, Plus, Search, Settings, Users, X } from "lucide-react";
import type { AppView, SessionSummary } from "../lib/types";
import { Badge, IconButton, SectionLabel, Skeleton, cx } from "./ui";

const MODES: { id: AppView; label: string; detail: string; icon: typeof MessageSquare }[] = [
  { id: "chat", label: "Chat", detail: "Single agent", icon: MessageSquare },
  { id: "crew", label: "Crew", detail: "Multi-agent", icon: Users },
  { id: "mission", label: "Mission control", detail: "Kanban & jobs", icon: LayoutDashboard },
  { id: "telemetry", label: "Telemetry & graph", detail: "Runtime & EX-Graph", icon: Activity },
];

function relative(value: string | number) {
  const time = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const diff = Math.max(0, Date.now() - time);
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

function SidebarBody({
  sessions,
  activeSessionId,
  query,
  onQuery,
  onSelectSession,
  onNewSession,
  view,
  onView,
  onSettings,
  loading,
  online,
  model,
  onClose,
}: {
  sessions: SessionSummary[];
  activeSessionId?: string;
  query: string;
  onQuery: (value: string) => void;
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  view: AppView;
  onView: (view: AppView) => void;
  onSettings: () => void;
  loading: boolean;
  online: boolean;
  model: string;
  onClose?: () => void;
}) {
  const reduce = useReducedMotion();
  const filtered = sessions.filter((session) => `${session.title} ${session.id}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="flex h-full min-h-0 w-[280px] flex-col border-r border-[var(--hairline)] bg-[#0b0b0d]">
      <div className="flex h-[68px] shrink-0 items-center justify-between px-4">
        <div className="flex items-center gap-3">
          <div className="grid size-9 place-items-center rounded-[11px] border border-[var(--hairline-strong)] bg-[linear-gradient(180deg,#1b1b20,#101013)] font-display text-[19px] text-[#d9f99d] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">◈</div>
          <div>
            <div className="font-display text-[15px] font-semibold tracking-[-0.04em] text-[var(--ink)]">EXELYN</div>
            <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-[var(--faint)]">agent workspace</div>
          </div>
        </div>
        {onClose ? <IconButton label="Close sidebar" onClick={onClose}><X size={16} /></IconButton> : null}
      </div>

      <div className="px-3">
        <button
          type="button"
          onClick={onNewSession}
          className="group flex h-10 w-full items-center justify-between rounded-[11px] border border-[var(--hairline-strong)] bg-white/[0.055] px-3 text-[13px] font-medium text-[var(--ink)] transition-[background-color,transform] duration-150 hover:bg-white/[0.09] active:scale-[0.985]"
        >
          <span className="flex items-center gap-2"><Plus size={15} className="text-[#d9f99d]" /> New session</span>
          <span className="font-mono text-[10px] text-[var(--faint)]">⌘ N</span>
        </button>
      </div>

      <div className="mt-5 flex min-h-0 flex-1 flex-col px-3">
        <div className="mb-2 flex items-center justify-between px-1">
          <SectionLabel>Sessions</SectionLabel>
          <span className="font-mono text-[10px] tabular-nums text-[var(--faint)]">{sessions.length}</span>
        </div>
        <label className="relative block">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--faint)]" />
          <input
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder="Search sessions"
            className="h-9 w-full rounded-[9px] border border-[var(--hairline)] bg-white/[0.025] pl-9 pr-3 text-[12.5px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:border-[var(--hairline-strong)] focus:bg-white/[0.04]"
          />
        </label>

        <div className="ex-scroll mt-2 min-h-0 flex-1 overflow-y-auto pb-4">
          {loading ? (
            <div className="space-y-2 px-1">
              {[0, 1, 2, 3].map((item) => <Skeleton key={item} className="h-11 w-full" />)}
            </div>
          ) : filtered.length === 0 ? (
            <p className="px-2 py-6 text-[12px] leading-relaxed text-[var(--faint)]">No sessions match. Start a new one above.</p>
          ) : (
            <div className="space-y-0.5">
              {filtered.map((session) => {
                const active = session.id === activeSessionId;
                return (
                  <button
                    key={session.id}
                    type="button"
                    onClick={() => onSelectSession(session.id)}
                    className={cx(
                      "group relative flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2.5 text-left transition-colors duration-150",
                      active ? "bg-white/[0.065] text-[var(--ink)]" : "text-[var(--muted)] hover:bg-white/[0.035] hover:text-[var(--ink)]",
                    )}
                  >
                    {active ? <motion.span layoutId="session-active" transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 40 }} className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-[#d9f99d]" /> : null}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium">{session.title || "Untitled session"}</span>
                      <span className="mt-0.5 block font-mono text-[9.5px] uppercase tracking-[0.08em] text-[var(--faint)]">{session.count ?? 0} messages · {relative(session.updatedAt)}</span>
                    </span>
                    <ChevronRight size={13} className={cx("shrink-0 transition-transform", active ? "text-[#d9f99d]" : "text-transparent group-hover:text-[var(--faint)]")} />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-[var(--hairline)] p-3">
        <SectionLabel>Workspace mode</SectionLabel>
        <div className="mt-2 space-y-0.5">
          {MODES.map((mode) => {
            const Icon = mode.icon;
            const active = view === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => onView(mode.id)}
                aria-current={active ? "page" : undefined}
                className={cx("relative flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors", active ? "text-[var(--ink)]" : "text-[var(--muted)] hover:bg-white/[0.035] hover:text-[var(--ink)]")}
              >
                {active ? <motion.span layoutId="mode-active" transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 40 }} className="absolute inset-0 rounded-[9px] border border-[var(--hairline)] bg-white/[0.05]" /> : null}
                <Icon size={14} className={cx("relative shrink-0", active ? "text-[#d9f99d]" : "")} />
                <span className="relative min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium">{mode.label}</span>
                  <span className="block truncate font-mono text-[9.5px] uppercase tracking-[0.08em] text-[var(--faint)]">{mode.detail}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-[var(--hairline)] pt-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className={cx("size-1.5 rounded-full", online ? "bg-[#6ee7b7]" : "bg-[var(--faint)]")} />
            <span className="truncate font-mono text-[10px] text-[var(--faint)]">{online ? "online" : "offline"} · {model}</span>
          </div>
          <IconButton label="Settings" onClick={onSettings}><Settings size={15} /></IconButton>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Badge tone="neutral">v2.24</Badge>
          <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--faint)]">local-first</span>
        </div>
      </div>
    </div>
  );
}

export function Sidebar(props: React.ComponentProps<typeof SidebarBody> & { open: boolean; mobileOpen: boolean; onMobileClose: () => void }) {
  const reduce = useReducedMotion();
  const { open, mobileOpen, onMobileClose, ...body } = props;
  return (
    <>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.aside
            initial={false}
            animate={{ width: 280, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 38 }}
            className="relative hidden shrink-0 overflow-hidden lg:block"
          >
            <SidebarBody {...body} />
          </motion.aside>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {mobileOpen ? (
          <>
            <motion.div key="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="ex-scrim fixed inset-0 z-40 lg:hidden" onClick={onMobileClose} />
            <motion.aside
              key="drawer"
              initial={reduce ? { opacity: 0 } : { x: "-100%" }}
              animate={reduce ? { opacity: 1 } : { x: 0 }}
              exit={reduce ? { opacity: 0 } : { x: "-100%" }}
              transition={reduce ? { duration: 0.12 } : { type: "spring", stiffness: 420, damping: 38 }}
              className="fixed inset-y-0 left-0 z-50 max-w-[86vw] shadow-[24px_0_80px_-32px_rgba(0,0,0,0.9)] lg:hidden"
            >
              <SidebarBody {...body} onClose={onMobileClose} />
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>
    </>
  );
}
