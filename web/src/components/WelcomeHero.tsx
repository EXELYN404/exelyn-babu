import { motion, useReducedMotion } from "motion/react";
import { TerminalPreview, type AgentSession } from "./design-for-ai/hero-terminal-agent";

const SESSION: AgentSession = {
  cwd: "~/workspace/exelyn-babu",
  branch: "feat/web-ui-rebuild",
  workBranch: "feat/web-ui-rebuild",
  command: 'exelyn "ship it"',
  reading: "Reading 42 files",
  readingDone: "42 files in 1.4s",
  plan: ["Strip the boxy chrome", "Center the first screen", "Stream the reply in place"],
  files: [
    { name: "web/", depth: 0 },
    { name: "src/", depth: 1 },
    { name: "App.tsx", depth: 2, last: true, added: 34, removed: 18 },
    { name: "components/", depth: 1, last: true, added: 12, removed: 9 },
  ],
  tests: [
    { name: "typecheck", time: "1.2s", run: 420 },
    { name: "production build", time: "2.1s", run: 700 },
  ],
  testSummary: "2 passed · 3.3s",
  pr: { number: 482, title: "Make the workspace quieter", href: "#", note: "Ready for a human look." },
};

const PROMPTS = [
  "Explain this repo",
  "Review the risks",
  "Plan a release",
];

export function WelcomeHero({ onSuggestion }: { onSuggestion: (text: string) => void }) {
  const reduce = useReducedMotion();
  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-5 py-10">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="ex-ambient absolute left-1/2 top-[18%] size-[520px] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(255,255,255,0.055),transparent_66%)] blur-2xl" />
        <div className="ex-ambient-slow absolute left-[58%] top-[42%] size-[420px] rounded-full bg-[radial-gradient(circle,rgba(120,160,255,0.035),transparent_68%)] blur-3xl" />
      </div>

      <motion.div
        initial={reduce ? false : { opacity: 0, y: 12, filter: "blur(8px)" }}
        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        className="relative w-full max-w-[820px]"
      >
        <div className="text-center">
          <h1 className="text-balance text-[clamp(2rem,4.4vw,3.25rem)] font-medium leading-[1.02] tracking-[-0.055em] text-[var(--ink)]">
            What do you want to build?
          </h1>
          <p className="mx-auto mt-3 max-w-[46ch] text-[14px] leading-relaxed text-[var(--muted)]">
            Ask for code, a review, or an artifact. Every tool stays visible.
          </p>
        </div>

        <div className="mx-auto mt-7 w-full max-w-[610px]">
          <TerminalPreview session={SESSION} tabTitle="exelyn" version="local" loopPause={8000} speed={4} />
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2 sm:flex-nowrap">
          {PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => onSuggestion(prompt)}
              className="shrink-0 whitespace-nowrap rounded-full bg-white/[0.035] px-3.5 py-2 text-[12.5px] text-[var(--muted)] transition-colors duration-150 hover:bg-white/[0.075] hover:text-[var(--ink)] active:scale-[0.99]"
            >
              {prompt}
            </button>
          ))}
        </div>
      </motion.div>
    </div>
  );
}
