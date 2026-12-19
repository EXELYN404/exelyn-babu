import { useEffect } from "react";
import { Boxes, Command, Cpu, Files, Gauge, Settings as SettingsIcon, Sparkles, Terminal } from "lucide-react";

type AboutPageProps = {
  provider: string;
  model: string;
  theme: "dark" | "light";
};

const SURFACES = [
  { icon: Terminal, name: "Thread", copy: "Conversation, attachments, and streamed answers." },
  { icon: Gauge, name: "Run", copy: "Live tool activity, evidence, and turn state." },
  { icon: Files, name: "Files", copy: "Browse the indexed workspace without leaving the app." },
  { icon: Cpu, name: "Runtime", copy: "Providers, telemetry, graph health, and limits." },
  { icon: SettingsIcon, name: "Settings", copy: "Models, appearance, and workspace preferences." },
];

const SHORTCUTS = [
  { keys: "⌘ K", label: "Threads and commands" },
  { keys: "⇧ ↵", label: "Send message" },
  { keys: "Esc", label: "Close overlays" },
];

export function AboutPage({ provider, model, theme }: AboutPageProps) {
  useEffect(() => {
    document.title = "EXELYN AI — About";
  }, []);

  return (
    <div className="grid gap-4 @2xl/ws:grid-cols-[1.15fr_0.85fr]">
      <section className="overflow-hidden rounded-[14px] border border-[var(--ws-line)] bg-[var(--ws-surface)]">
        <div className="border-b border-[var(--ws-line)] p-5 @lg/ws:p-6">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--ws-faint)]">
            <Sparkles className="size-3.5" aria-hidden="true" />
            local-first coding agent
          </div>
          <h2 className="mt-3 font-display text-[clamp(1.5rem,2.4cqi,2rem)] font-medium tracking-[-0.04em]">A workspace that stays out of the way.</h2>
          <p className="mt-3 max-w-[52ch] text-[13.5px] leading-relaxed text-[var(--ws-muted)]">
            EXELYN AI keeps the conversation, the run evidence, and the files in one quiet surface. It is built to inspect, change, and explain a workspace without turning the interface into a dashboard.
          </p>
        </div>
        <dl className="grid grid-cols-2 divide-x divide-[var(--ws-line)]">
          <div className="p-4">
            <dt className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-[var(--ws-faint)]">active provider</dt>
            <dd className="mt-1 truncate text-[13px] font-medium">{provider}</dd>
          </div>
          <div className="p-4">
            <dt className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-[var(--ws-faint)]">active model</dt>
            <dd className="mt-1 truncate font-mono text-[11px]" title={model}>{model}</dd>
          </div>
        </dl>
      </section>

      <section className="rounded-[14px] border border-[var(--ws-line)] bg-[var(--ws-surface)] p-5">
        <div className="flex items-center gap-2">
          <Boxes className="size-4 text-[var(--ws-muted)]" aria-hidden="true" />
          <h3 className="text-[13px] font-medium">Five surfaces</h3>
        </div>
        <ul className="mt-4 space-y-3">
          {SURFACES.map(({ icon: Icon, name, copy }) => (
            <li key={name} className="flex gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-[7px] border border-[var(--ws-line)] text-[var(--ws-muted)]">
                <Icon className="size-3.5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-[12.5px] font-medium">{name}</span>
                <span className="mt-0.5 block text-[11.5px] leading-snug text-[var(--ws-muted)]">{copy}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-[14px] border border-[var(--ws-line)] bg-[var(--ws-surface)] p-5">
        <div className="flex items-center gap-2">
          <Command className="size-4 text-[var(--ws-muted)]" aria-hidden="true" />
          <h3 className="text-[13px] font-medium">Keyboard</h3>
        </div>
        <dl className="mt-4 space-y-2.5">
          {SHORTCUTS.map((item) => (
            <div key={item.keys} className="flex items-center justify-between gap-4">
              <dt className="text-[12px] text-[var(--ws-muted)]">{item.label}</dt>
              <dd className="rounded-[6px] border border-[var(--ws-line)] bg-[var(--ws-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ws-ink)]">{item.keys}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="rounded-[14px] border border-[var(--ws-line)] bg-[var(--ws-surface)] p-5">
        <p className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-[var(--ws-faint)]">build</p>
        <p className="mt-2 font-display text-[1.35rem] tracking-[-0.03em]">EXELYN AI 2.24</p>
        <p className="mt-1 text-[12px] text-[var(--ws-muted)]">{theme === "dark" ? "Dark" : "Light"} workspace · local runtime</p>
        <p className="mt-4 border-t border-[var(--ws-line)] pt-3 font-mono text-[10px] leading-relaxed text-[var(--ws-faint)]">
          Files stay on this machine. Provider calls use the key configured in Settings.
        </p>
      </section>
    </div>
  );
}
