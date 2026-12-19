import { useState } from "react";
import { KeyRound } from "lucide-react";
import { FloatingLabelField } from "./design-for-ai/input-floating-label";
import { PressDepthButton } from "./design-for-ai/button-press-depth";
import { InlineAlert } from "./design-for-ai/feedback-inline-alert";
import { setToken } from "../lib/api";

export function TokenGate({ error, theme, accent, onUnlock }: { error: string; theme: "dark" | "light"; accent: string; onUnlock: () => Promise<void> }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");

  const unlock = async () => {
    if (!value.trim()) { setLocalError("Paste the access token printed by the local runtime."); return; }
    setBusy(true);
    setLocalError("");
    setToken(value.trim());
    try { await onUnlock(); } catch (err) { setLocalError(err instanceof Error ? err.message : "The token was refused."); } finally { setBusy(false); }
  };

  return (
    <main className="token-stage">
      <div className="w-full max-w-[460px] space-y-5">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-[10px] border border-white/10 bg-white/[0.03] font-serif text-lg">E</span>
          <div>
            <p className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-white/40">Exelyn runtime</p>
            <p className="text-[13px] text-white/60">Local workspace</p>
          </div>
        </div>
        <div>
          <h1 className="font-display text-[clamp(2rem,1.4rem+2vw,2.8rem)] font-semibold leading-[1.02] tracking-[-0.045em]">Unlock this workspace</h1>
          <p className="mt-3 max-w-[38ch] text-[14px] leading-relaxed text-white/55">The API is running behind a token. Paste the value from the terminal to open the thread.</p>
        </div>
        <FloatingLabelField
          label="Access token"
          helper="Stored in this browser only. Never sent anywhere else."
          prefix={<KeyRound className="size-4" aria-hidden="true" />}
          value={value}
          onValueChange={setValue}
          type="password"
          size="md"
          theme={theme}
          onKeyDown={(event) => { if (event.key === "Enter") void unlock(); }}
        />
        <PressDepthButton label={busy ? "Checking token" : "Open workspace"} variant="primary" size="lg" block accent={accent} theme={theme} state={busy ? "loading" : "idle"} onPress={unlock} />
        {localError || error ? <InlineAlert title="Workspace locked" description={localError || error} tone="warning" theme={theme} /> : null}
      </div>
    </main>
  );
}
