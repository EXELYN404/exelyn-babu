import { motion, useReducedMotion } from "motion/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { CodeBlock } from "./design-for-ai/devtools-code-block";

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export function IconButton({
  label,
  children,
  active = false,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        "grid size-9 shrink-0 place-items-center rounded-[10px] border border-transparent text-[var(--muted)]",
        "transition-[background-color,border-color,color,transform] duration-150 ease-out",
        "hover:border-[var(--hairline)] hover:bg-white/[0.045] hover:text-[var(--ink)] active:scale-[0.96]",
        active && "border-[var(--hairline-strong)] bg-white/[0.06] text-[var(--ink)]",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function Badge({ children, tone = "neutral", className = "" }: { children: ReactNode; tone?: "neutral" | "accent" | "success" | "warning" | "danger"; className?: string }) {
  const tones = {
    neutral: "border-[var(--hairline)] bg-white/[0.035] text-[var(--muted)]",
    accent: "border-[#d9f99d]/20 bg-[#d9f99d]/10 text-[#d9f99d]",
    success: "border-[#6ee7b7]/20 bg-[#6ee7b7]/10 text-[#6ee7b7]",
    warning: "border-[#fbbf24]/20 bg-[#fbbf24]/10 text-[#fbbf24]",
    danger: "border-[#f87171]/20 bg-[#f87171]/10 text-[#f87171]",
  } as const;
  return <span className={cx("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em]", tones[tone], className)}>{children}</span>;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-md bg-white/[0.055]", className)} />;
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--faint)]">{children}</div>;
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex min-h-[240px] flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 grid size-12 place-items-center rounded-2xl border border-[var(--hairline)] bg-white/[0.035] text-[var(--muted)]">
        <span className="font-display text-xl">◈</span>
      </div>
      <h3 className="font-display text-[19px] font-medium tracking-[-0.03em] text-[var(--ink)]">{title}</h3>
      <p className="mt-2 max-w-[38ch] text-[13px] leading-relaxed text-[var(--muted)]">{body}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function CodeSurface({ filename, code, language = "ts" }: { filename: string; code: string; language?: string }) {
  return (
    <CodeBlock
      theme="dark"
      files={[{ id: filename, name: filename, lines: code.split("\n") }]}
      file={filename}
      accent="#d9f99d"
      className="[&_.cb]:!shadow-none"
    />
  );
}

export function Markdown({ text, onOpenFile }: { text: string; onOpenFile?: (path: string) => void }) {
  const reduce = useReducedMotion();
  const parts = String(text || "").split(/(```[\s\S]*?```)/g).filter(Boolean);
  return (
    <div className="space-y-3 text-[14.5px] leading-[1.68] tracking-[-0.006em] text-[#d7d7dc]">
      {parts.map((part, index) => {
        const fence = part.match(/^```([\w.+-]*)\n([\s\S]*?)```$/);
        if (fence) {
          const lang = fence[1] || "text";
          const code = fence[2].replace(/\n$/, "");
          return (
            <motion.div key={index} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}>
              <CodeSurface filename={`snippet.${lang === "text" ? "txt" : lang}`} code={code} language={lang} />
            </motion.div>
          );
        }
        return part.split(/\n{2,}/).filter(Boolean).map((paragraph, pIndex) => (
          <p key={`${index}-${pIndex}`} className="whitespace-pre-wrap">
            {paragraph.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g).filter(Boolean).map((token, tIndex) => {
              if (token.startsWith("**") && token.endsWith("**")) return <strong key={tIndex} className="font-semibold text-[var(--ink)]">{token.slice(2, -2)}</strong>;
              if (token.startsWith("`") && token.endsWith("`")) return <code key={tIndex} className="rounded-md border border-[var(--hairline)] bg-white/[0.05] px-1.5 py-0.5 font-mono text-[12.5px] text-[#e4e4e7]">{token.slice(1, -1)}</code>;
              const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
              if (link) return <button key={tIndex} type="button" onClick={() => onOpenFile?.(link[2])} className="text-[#d9f99d] underline decoration-[#d9f99d]/30 underline-offset-2 hover:decoration-[#d9f99d]">{link[1]}</button>;
              return <span key={tIndex}>{token}</span>;
            })}
          </p>
        ));
      })}
    </div>
  );
}
