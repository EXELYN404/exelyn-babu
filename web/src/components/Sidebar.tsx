import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Activity, LayoutDashboard, MessageSquare, Plus, Search, Settings, Users, X } from "lucide-react";
import type { AppView, SessionSummary } from "../lib/types";
import { cx } from "./ui";

const MODES: { id: AppView; label: string; icon: typeof MessageSquare }[] = [
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "crew", label: "Crew", icon: Users },
  { id: "mission", label: "Mission Control", icon: LayoutDashboard },
  { id: "telemetry", label: "Telemetry", icon: Activity },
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
  collapsed,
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
  collapsed: boolean;
  onClose?: () => void;
}) {
  const filtered = sessions.filter((session) => `${session.title} ${session.id}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className={cx("flex h-full min-h-0 flex-col bg-[var(--sidebar)]", collapsed ? "w-16" : "w-60")}>
      <div className={cx("flex h-12 shrink-0 items-center", collapsed ? "justify-center px-2" : "justify-between px-3")}>
        <div className="flex items-center gap-2.5">
          <div className="grid size-7 shrink-0 place-items-center rounded-[8px] bg-white/[0.07] text-[13px] text-[var(--ink)]">◈</div>
          {!collapsed ? <span className="text-[13px] font-semibold tracking-[-0.02em] text-[var(--ink)]">EXELYN</span> : null}
        </div>
        {!collapsed ? (
          <div className="flex items-center gap-1">
            <button type="button" onClick={onNewSession} aria-label="New chat" title="New chat" className="grid size-8 place-items-center rounded-lg text-[var(--muted)] transition-colors hover:bg-white/[0.06] hover:text-[var(--ink)]"><Plus size={16} /></button>
            {onClose ? <button type="button" onClick={onClose} aria-label="Close sidebar" className="grid size-8 place-items-center rounded-lg text-[var(--muted)] hover:bg-white/[0.06] hover:text-[var(--ink)]"><X size={15} /></button> : null}
          </div>
        ) : (
          <button type="button" onClick={onNewSession} aria-label="New chat" title="New chat" className="absolute mt-12 grid size-7 place-items-center rounded-lg text-[var(--muted)] hover:bg-white/[0.06] hover:text-[var(--ink)]"><Plus size={15} /></button>
        )}
      </div>

      {!collapsed ? (
        <>
          <div className="px-2 pt-1">
            <label className="relative block">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--faint)]" />
              <input
                value={query}
                onChange={(event) => onQuery(event.target.value)}
                placeholder="Search chats"
                className="h-8 w-full rounded-lg bg-white/[0.035] pl-8 pr-2.5 text-[12px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:bg-white/[0.055]"
              />
            </label>
          </div>

          <nav className="mt-3 space-y-0.5 px-2">
            {MODES.map((mode) => {
              const Icon = mode.icon;
              const active = view === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => onView(mode.id)}
                  aria-current={active ? "page" : undefined}
                  className={cx("flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[12.5px] transition-colors", active ? "bg-white/[0.065] text-[var(--ink)]" : "text-[var(--muted)] hover:bg-white/[0.035] hover:text-[var(--ink)]")}
                >
                  <Icon size={14} className="shrink-0" />
                  <span className="truncate">{mode.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="ex-scroll mt-4 min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {loading ? (
              <div className="space-y-1 px-1">{[0, 1, 2, 3, 4].map((item) => <div key={item} className="h-7 animate-pulse rounded-md bg-white/[0.035]" />)}</div>
            ) : filtered.length === 0 ? (
              <p className="px-2 py-4 text-[11.5px] leading-relaxed text-[var(--faint)]">No chats yet.</p>
            ) : (
              <div className="space-y-0.5">
                {filtered.slice(0, 14).map((session, index) => {
                  const active = session.id === activeSessionId;
                  return (
                    <button
                      key={`${session.id}-${index}`}
                      type="button"
                      onClick={() => onSelectSession(session.id)}
                      className={cx("group flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left transition-colors", active ? "bg-white/[0.06] text-[var(--ink)]" : "text-[var(--muted)] hover:bg-white/[0.035] hover:text-[var(--ink)]")}
                    >
                      <span className="min-w-0 flex-1 truncate text-[12.5px]">{session.title || "Untitled chat"}</span>
                      <span className="shrink-0 text-[10.5px] text-[var(--faint)] opacity-0 transition-opacity group-hover:opacity-100">{relative(session.updatedAt)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        <nav className="mt-10 flex flex-1 flex-col items-center gap-1 px-2">
          {MODES.map((mode) => {
            const Icon = mode.icon;
            const active = view === mode.id;
            return (
              <button key={mode.id} type="button" onClick={() => onView(mode.id)} aria-label={mode.label} title={mode.label} className={cx("grid size-9 place-items-center rounded-lg transition-colors", active ? "bg-white/[0.07] text-[var(--ink)]" : "text-[var(--faint)] hover:bg-white/[0.04] hover:text-[var(--ink)]")}><Icon size={15} /></button>
            );
          })}
        </nav>
      )}

      <div className={cx("flex shrink-0 items-center", collapsed ? "flex-col gap-2 px-2 py-3" : "justify-between px-3 py-3")}>
        <div className="flex items-center gap-2">
          <span className={cx("size-1.5 rounded-full", online ? "bg-[var(--success)]" : "bg-[var(--faint)]")} />
          {!collapsed ? <span className="text-[11.5px] text-[var(--muted)]">{online ? "Connected" : "Offline"}</span> : null}
        </div>
        <button type="button" onClick={onSettings} aria-label="Settings" title="Settings" className="grid size-8 place-items-center rounded-lg text-[var(--faint)] transition-colors hover:bg-white/[0.06] hover:text-[var(--ink)]"><Settings size={15} /></button>
      </div>
    </div>
  );
}

type SidebarProps = Omit<React.ComponentProps<typeof SidebarBody>, "collapsed"> & { open: boolean; mobileOpen: boolean; onMobileClose: () => void };

export function Sidebar(props: SidebarProps) {
  const reduce = useReducedMotion();
  const { open, mobileOpen, onMobileClose, ...body } = props;
  return (
    <>
      <motion.aside
        initial={false}
        animate={{ width: open ? 240 : 64 }}
        transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 38 }}
        className="relative hidden shrink-0 overflow-hidden lg:block"
      >
        <SidebarBody {...body} collapsed={!open} />
      </motion.aside>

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
              className="fixed inset-y-0 left-0 z-50 max-w-[86vw] bg-[var(--sidebar)] shadow-[24px_0_80px_-32px_rgba(0,0,0,0.9)] lg:hidden"
            >
              <SidebarBody {...body} collapsed={false} onClose={onMobileClose} />
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>
    </>
  );
}
