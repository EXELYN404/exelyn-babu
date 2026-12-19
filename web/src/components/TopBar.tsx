import { Menu, PanelLeftClose, PanelLeftOpen, PanelRight, Share2 } from "lucide-react";

export function TopBar({
  sidebarOpen,
  inspectorOpen,
  onMenu,
  onInspector,
  onShare,
}: {
  sidebarOpen: boolean;
  inspectorOpen: boolean;
  onMenu: () => void;
  onInspector: () => void;
  onShare: () => void;
}) {
  return (
    <header className="relative z-20 flex h-12 shrink-0 items-center justify-between px-3 sm:px-4">
      <button
        type="button"
        onClick={onMenu}
        aria-label={sidebarOpen ? "Collapse sidebar" : "Open sidebar"}
        className="grid size-8 place-items-center rounded-lg text-[var(--faint)] transition-colors hover:bg-white/[0.055] hover:text-[var(--ink)]"
      >
        <span className="lg:hidden"><Menu size={16} /></span>
        <span className="hidden lg:block">{sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}</span>
      </button>

      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={onInspector}
          aria-label={inspectorOpen ? "Close inspector" : "Open inspector"}
          aria-pressed={inspectorOpen}
          className={`grid size-8 place-items-center rounded-lg transition-colors ${inspectorOpen ? "bg-white/[0.07] text-[var(--ink)]" : "text-[var(--faint)] hover:bg-white/[0.055] hover:text-[var(--ink)]"}`}
        >
          <PanelRight size={16} />
        </button>
        <button type="button" onClick={onShare} aria-label="Share chat" className="grid size-8 place-items-center rounded-lg text-[var(--faint)] transition-colors hover:bg-white/[0.055] hover:text-[var(--ink)]">
          <Share2 size={15} />
        </button>
      </div>
    </header>
  );
}
