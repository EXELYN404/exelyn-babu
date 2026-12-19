import { useState } from "react";
import { setToken } from "../lib/api";
import { Button } from "../affectui/button";
import { Card, CardContent, CardHeader } from "../affectui/card";
import { TextField } from "../affectui/text-field";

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
    <div className="gate">
      <div className="gate-card">
        <Card>
          <CardHeader title="Unlock this workspace" description="Paste the token from server/.token, or open the URL with ?token=…" />
          <CardContent>
            <div className="gate-form">
              <TextField autoFocus value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void submit(); }} type="password" placeholder="Web token" aria-label="Web token" />
              <Button variant="primary" loading={busy} disabled={!value.trim()} onClick={() => void submit()}>Unlock</Button>
            </div>
            {error ? <p className="gate-error">{error}</p> : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
