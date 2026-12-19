import { Menu, PanelRight, Share2, Settings2, Command } from "lucide-react";
import type { AppView } from "../lib/types";
import { Badge } from "../affectui/badge";
import { Breadcrumb } from "../affectui/breadcrumb";
import { Button } from "../affectui/button";
import { IconButton } from "../affectui/icon-button";
import { Kbd } from "../affectui/kbd";

const LABEL: Record<AppView, string> = { chat: "Chat", crew: "Agents", telemetry: "Runtime" };

export function TopBar({
  view,
  online,
  inspectorOpen,
  onMenu,
  onInspector,
  onShare,
  onSettings,
  onCommands,
}: {
  view: AppView;
  online: boolean;
  inspectorOpen: boolean;
  onMenu: () => void;
  onInspector: () => void;
  onShare: () => void;
  onSettings: () => void;
  onCommands: () => void;
}) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <IconButton className="mobile-only" label="Open navigation" icon={<Menu size={16} />} onClick={onMenu} />
        <Breadcrumb className="desktop-only" items={[{ label: "Exelyn", icon: <span style={{ width: 7, height: 7, borderRadius: 999, background: "#d4d4d8" }} /> }, { label: LABEL[view] }]} maxItems={3} />
        <span className="topbar-title mobile-only">{LABEL[view]}</span>
        <span className="topbar-divider" />
        <span className="topbar-status">
          <Badge tone={online ? "success" : "neutral"} size="sm" dot live={online}>{online ? "online" : "offline"}</Badge>
        </span>
      </div>

      <div className="topbar-right">
        <Button variant="ghost" size="sm" icon={<Command size={13} />} onClick={onCommands} aria-label="Open command palette">
          <span className="desktop-only" style={{ color: "var(--faint)", fontSize: 11 }}>Commands</span>
          <Kbd keys={["mod", "K"]} size="sm" />
        </Button>
        <div className="topbar-actions">
          <IconButton label={inspectorOpen ? "Close inspector" : "Open inspector"} icon={<PanelRight size={16} />} pressed={inspectorOpen} onClick={onInspector} />
          <IconButton label="Share session" icon={<Share2 size={15} />} onClick={onShare} />
          <IconButton label="Settings" icon={<Settings2 size={15} />} onClick={onSettings} />
        </div>
      </div>
    </header>
  );
}
