import { motion } from "motion/react";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { setToken } from "../lib/api";

export function TokenGate({ onUnlock, error }: { onUnlock: () => void; error?: string }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!value.trim()) return;
    setBusy(true);
    setToken(value.trim());
    await onUnlock();
    setBusy(false);
  };
  return (
    <div className="ex-scrim fixed inset-0 z-[80] grid place-items-center p-4">
      <motion.div initial={{ opacity: 0, y: 10, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }} className="w-full max-w-[400px] rounded-2xl bg-[#121215] p-5 shadow-[0_32px_90px_-24px_rgba(0,0,0,0.95)]">
        <h2 className="text-[22px] font-medium leading-[1.05] tracking-[-0.045em] text-[var(--ink)]">Unlock this workspace</h2>
        <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--muted)]">Paste the token from <span className="text-[var(--ink)]">server/.token</span>, or open the URL with <span className="font-mono text-[11px] text-[var(--ink)]">?token=…</span>.</p>
        <div className="mt-4 flex gap-1.5">
          <input autoFocus value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void submit(); }} type="password" placeholder="Web token" className="h-9 min-w-0 flex-1 rounded-lg bg-white/[0.045] px-3 font-mono text-[11px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:bg-white/[0.065]" />
          <button type="button" disabled={busy || !value.trim()} onClick={() => void submit()} className="flex h-9 items-center gap-1.5 rounded-lg bg-[var(--ink)] px-3 text-[11.5px] font-medium text-[#0b0b0d] disabled:opacity-30">{busy ? <Loader2 size={13} className="animate-spin" /> : null}Unlock</button>
        </div>
        {error ? <p className="mt-2 text-[11px] text-[#f87171]">{error}</p> : null}
      </motion.div>
    </div>
  );
}
