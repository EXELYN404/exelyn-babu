import { Activity, LayoutGrid, MessageSquare, Plus, Search, Settings2, Sparkles, Users, X } from "lucide-react";
import type { AppView, SessionSummary } from "../lib/types";
import { relativeTime } from "../lib/format";
import { Avatar } from "../affectui/avatar";
import { Badge } from "../affectui/badge";
import { Button } from "../affectui/button";
import { IconButton } from "../affectui/icon-button";
import { ScrollArea } from "../affectui/scroll-area";
import { Separator } from "../affectui/separator";
import { TextField } from "../affectui/text-field";

const MODES: { id: AppView; label: string; icon: typeof MessageSquare }[] = [
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "crew", label: "Agents", icon: Users },
  { id: "telemetry", label: "Runtime", icon: Activity },
];

type SidebarProps = {
  sessions: SessionSummary[];
  activeSessionId?: string;
  query: string;
  onQuery: (value: string) => void;
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  view: AppView;
  onView: (view: AppView) => void;
  onSettings: () => void;
  onToggle: () => void;
  loading: boolean;
  online: boolean;
  open: boolean;
  mobileOpen: boolean;
  onMobileClose: () => void;
};

export function Sidebar({ sessions, activeSessionId, query, onQuery, onSelectSession, onNewSession, view, onView, onSettings, onToggle, loading, online, open, mobileOpen, onMobileClose }: SidebarProps) {
  const visible = sessions.filter((session) => (session.count ?? 0) > 0 || session.id === activeSessionId);
  const filtered = visible.filter((session) => `${session.title} ${session.id}`.toLowerCase().includes(query.toLowerCase())).slice(0, 12);
  const collapsed = !open;

  return (
    <aside className="sidebar" data-collapsed={collapsed} data-mobile-open={mobileOpen} aria-label="Workspace navigation">
      <div className="sidebar-inner">
        <div className="brand-row">
          <div className="brand">
            <Avatar name="Exelyn" kind="agent" size={32} shape="square" color="#d4d4d8" />
            <div className="brand-copy">
              <div className="brand-name">Exelyn</div>
              <div className="brand-meta">agent workspace</div>
            </div>
          </div>
          <IconButton className="mobile-only" label="Close sidebar" icon={<X size={15} />} onClick={onMobileClose} />
          <IconButton className="desktop-only" label={collapsed ? "Expand sidebar" : "Collapse sidebar"} icon={collapsed ? <Sparkles size={15} /> : <LayoutGrid size={15} />} onClick={onToggle} />
        </div>

        <div className="side-actions">
          <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={onNewSession} style={{ flex: 1 }}>New chat</Button>
          <IconButton label="Search chats" icon={<Search size={14} />} onClick={() => document.getElementById("session-search")?.focus()} />
        </div>

        <div className="side-search">
          <TextField id="session-search" size="sm" value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Search sessions" prefix={<Search size={13} />} aria-label="Search sessions" />
        </div>

        <nav className="side-nav" aria-label="Workspace sections">
          {MODES.map((mode) => {
            const Icon = mode.icon;
            const active = view === mode.id;
            return (
              <Button key={mode.id} variant="ghost" className="nav-btn" data-active={active || undefined} icon={<Icon size={14} />} onClick={() => onView(mode.id)} aria-current={active ? "page" : undefined}>
                {mode.label}
              </Button>
            );
          })}
        </nav>

        <Separator />
        <div className="side-label">Recent</div>

        <div className="side-sessions">
          <ScrollArea type="hover" fade>
            {loading ? (
              <div className="session-list">{[0, 1, 2, 3, 4, 5].map((item) => <div key={item} style={{ height: 30, borderRadius: 8, background: "rgba(255,255,255,.035)", margin: "1px 2px" }} />)}</div>
            ) : filtered.length === 0 ? (
              <p className="side-empty">No sessions yet. Start with a question or a change.</p>
            ) : (
              <div className="session-list">
                {filtered.map((session, index) => {
                  const active = session.id === activeSessionId;
                  return (
                    <Button key={`${session.id}-${index}`} variant="ghost" className="session-btn" data-active={active || undefined} onClick={() => onSelectSession(session.id)}>
                      <span className="session-title">{session.title || "Untitled session"}</span>
                      <span className="session-time">{relativeTime(session.updatedAt)}</span>
                    </Button>
                  );
                })}
              </div>
            )}
          </ScrollArea>
        </div>

        <div className="side-foot">
          <div className="side-status">
            <span className="side-status-dot" data-online={online} />
            <span className="side-foot-copy">{online ? "Connected" : "Offline"}</span>
            {!collapsed ? <Badge tone={online ? "success" : "neutral"} size="sm" dot>{online ? "live" : "local"}</Badge> : null}
          </div>
          <IconButton label="Settings" icon={<Settings2 size={15} />} onClick={onSettings} />
        </div>
      </div>
    </aside>
  );
}
