import { useEffect, useMemo, useState } from "react";
import { SettingsPanel, type SettingsSection, type SettingsValues } from "./design-for-ai/settings-panel";
import { ShortcutReference } from "./design-for-ai/primitives-shortcut-reference";
import { InlineAlert } from "./design-for-ai/feedback-inline-alert";
import { api } from "../lib/api";
import type { Provider } from "../lib/types";

type Props = {
  providers: Provider[];
  activeProvider: string;
  activeModel: string;
  theme: "dark" | "light";
  accent: string;
  onRefresh: () => Promise<void> | void;
  onTheme: (theme: "dark" | "light") => void;
};

export function SettingsSurface({ providers, activeProvider, activeModel, theme, accent, onRefresh, onTheme }: Props) {
  const [values, setValues] = useState<SettingsValues>({
    thinking: true,
    autoScroll: true,
    density: "comfortable",
    autoSpeak: false,
    voice: "id-ID-GadisNeural",
    activeProvider,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    api.settings()
      .then((data) => {
        if (!alive) return;
        setValues((current) => ({
          ...current,
          thinking: data.thinking !== false,
          autoScroll: data.autoScroll !== false,
          density: String(data.density || current.density),
          autoSpeak: Boolean(data.autoSpeak),
          voice: String(data.voice || current.voice),
          activeProvider,
        }));
      })
      .catch((err: Error) => { if (alive) setError(err.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [activeProvider]);

  const sections = useMemo<SettingsSection[]>(() => [
    {
      id: "runtime",
      label: "Runtime",
      description: "Preferences stored by the local Exelyn API.",
      rows: [
        { id: "thinking", label: "Show reasoning", hint: "Keep the live activity trace visible in the run rail.", kind: "toggle" },
        { id: "autoScroll", label: "Follow output", hint: "Stay pinned to the newest message while the agent writes.", kind: "toggle" },
        { id: "density", label: "Density", kind: "segmented", options: [{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }] },
        { id: "autoSpeak", label: "Speak answers", hint: "Use the local TTS endpoint after a completed reply.", kind: "toggle" },
        { id: "voice", label: "Voice", kind: "select", options: [{ value: "id-ID-GadisNeural", label: "Indonesian · Gadis" }, { value: "en-US-AriaNeural", label: "English · Aria" }] },
      ],
    },
    {
      id: "providers",
      label: "Providers",
      description: "The active connection is used for the next turn. Keys stay on this machine.",
      rows: [
        { id: "activeProvider", label: "Active provider", kind: "select", options: providers.filter((provider) => !provider.retired).map((provider) => ({ value: provider.id, label: provider.name })) },
        ...providers.filter((provider) => !provider.retired).map((provider) => ({
          id: `key-${provider.id}`,
          label: provider.name,
          hint: provider.hasKey || provider.set ? `connected · ${provider.id}` : `${provider.id}${provider.local ? " · local" : ""}${provider.freeTier ? " · free tier" : ""}`,
          kind: "text" as const,
          placeholder: provider.hasKey || provider.set ? "Replace key" : "Paste API key",
        })),
      ],
    },
    {
      id: "appearance",
      label: "Appearance",
      description: "The surface theme. Every installed component follows it.",
      rows: [
        { id: "theme", label: "Theme", kind: "segmented", options: [{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }] },
      ],
    },
  ], [providers]);

  const save = async (next: SettingsValues) => {
    setError("");
    const provider = String(next.activeProvider || activeProvider);
    for (const item of providers) {
      const key = String(next[`key-${item.id}`] || "").trim();
      if (key) await api.connectProvider({ id: item.id, apiKey: key });
    }
    await api.activateProvider({ id: provider, model: activeModel });
    await api.saveSettings({
      thinking: next.thinking !== false,
      autoScroll: next.autoScroll !== false,
      density: String(next.density || "comfortable"),
      autoSpeak: Boolean(next.autoSpeak),
      voice: String(next.voice || "id-ID-GadisNeural"),
    });
    setValues(next);
    if (next.theme === "light" || next.theme === "dark") onTheme(next.theme);
    await onRefresh();
  };

  if (loading) return <InlineAlert title="Reading settings" description="Loading provider state and local preferences." tone="info" theme={theme} />;
  return (
    <div className="space-y-5">
      {error ? <InlineAlert title="Settings could not load" description={error} tone="warning" theme={theme} /> : null}
      <SettingsPanel
        title="Workspace settings"
        description="Provider connections, runtime preferences and surface theme."
        sections={sections}
        initialValues={{ ...values, theme }}
        onSave={save}
        onChange={(next) => setValues(next)}
        accent={accent}
        theme={theme}
      />
      <ShortcutReference
        title="Keyboard"
        theme={theme}
        items={[
          { id: "palette", label: "Open the command palette", keys: ["⌘", "K"], group: "Navigation" },
          { id: "new", label: "Start a new thread", keys: ["⌘", "N"], group: "Thread" },
          { id: "stop", label: "Stop the current turn", keys: ["Esc"], group: "Thread" },
          { id: "run", label: "Open the run rail", keys: ["G", "R"], group: "Navigation" },
        ]}
      />
    </div>
  );
}
