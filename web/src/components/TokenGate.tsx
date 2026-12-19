import { motion } from "motion/react";
import { KeyRound, Loader2 } from "lucide-react";
import { useState } from "react";
import { setToken } from "../lib/api";
import { Badge, IconButton } from "./ui";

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
      <motion.div initial={{ opacity: 0, y: 10, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }} className="w-full max-w-[420px] rounded-[16px] border border-[var(--hairline-strong)] bg-[#111114] p-5 shadow-[0_32px_90px_-24px_rgba(0,0,0,0.95)]">
        <div className="flex items-center justify-between"><Badge tone="warning">local auth</Badge><KeyRound size={16} className="text-[#d9f99d]" /></div>
        <h2 className="mt-4 font-display text-[24px] font-medium leading-[1.02] tracking-[-0.05em] text-[var(--ink)]">Unlock this workspace.</h2>
        <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--muted)]">Paste the web token from the server log or open the URL that includes <code className="font-mono text-[11px] text-[#d9f99d]">?token=…</code>.</p>
        <div className="mt-4 flex gap-1.5"><input autoFocus value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void submit(); }} type="password" placeholder="Web token" className="h-10 min-w-0 flex-1 rounded-[8px] border border-[var(--hairline)] bg-[#0d0d0f] px-3 font-mono text-[11px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)] focus:border-[var(--hairline-strong)]" /><button type="button" disabled={busy || !value.trim()} onClick={() => void submit()} className="flex h-10 items-center gap-1.5 rounded-[8px] bg-[#d9f99d] px-3 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[#101013] disabled:opacity-40">{busy ? <Loader2 size={13} className="animate-spin" /> : null} unlock</button></div>
        {error ? <p className="mt-2 text-[11px] text-[#f87171]">{error}</p> : null}
      </motion.div>
    </div>
  );
}
