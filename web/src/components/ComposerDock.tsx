import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowUp, ChevronDown, FileText, Plus, Slash, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Provider } from "../lib/types";
import { api } from "../lib/api";
import { ModelPicker } from "./ModelPicker";
import { cx } from "./ui";

function safeName(name: string) {
  return name.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").slice(0, 80) || "attachment.txt";
}

export function ComposerDock({
  busy,
  files,
  providers,
  activeProvider,
  activeModel,
  onSend,
  onStop,
  onCommands,
  onOpenFile,
  onSelectModel,
}: {
  busy: boolean;
  files: string[];
  providers: Provider[];
  activeProvider: string;
  activeModel: string;
  onSend: (text: string, attachments: string[]) => Promise<void> | void;
  onStop: () => void;
  onCommands: () => void;
  onOpenFile: (path: string) => void;
  onSelectModel: (provider: string, model: string) => Promise<void> | void;
}) {
  const reduce = useReducedMotion();
  const input = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [picker, setPicker] = useState(false);
  const [error, setError] = useState("");

  const providerName = (providers.find((provider) => provider.id === activeProvider)?.name || activeProvider || "Provider").split(" ")[0];
  const modelName = activeModel === "auto" ? "auto" : (activeModel.split("/").pop() || activeModel).split("-")[0];

  const resize = () => {
    const node = textarea.current;
    if (!node) return;
    node.style.height = "0px";
    node.style.height = `${Math.min(node.scrollHeight, 160)}px`;
  };

  useEffect(resize, [text]);

  const addFiles = async (list: FileList | File[]) => {
    const incoming = Array.from(list);
    if (!incoming.length) return;
    setUploading(true);
    setError("");
    const next = [...attachments];
    for (const file of incoming) {
      const name = safeName(file.name);
      const path = `memory/uploads/${Date.now()}-${name}`;
      const textLike = /^(text\/|application\/(json|javascript|xml|x-yaml|typescript))/i.test(file.type) || /\.(md|txt|json|js|jsx|ts|tsx|css|html|py|sh|yml|yaml|toml|rs|go|java|c|cpp|h)$/i.test(name);
      try {
        if (textLike) {
          await api.writeFile(path, await file.text());
          next.push(path);
        } else {
          next.push(name);
          setError("Binary files are attached by name only.");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed");
      }
    }
    setAttachments([...new Set(next)]);
    setUploading(false);
  };

  const submit = async () => {
    const value = text.trim();
    if (!value || busy) return;
    await onSend(value, attachments);
    setText("");
    setAttachments([]);
    window.setTimeout(resize, 0);
  };

  return (
    <div className="shrink-0 px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-2">
      <div className="relative mx-auto w-full max-w-2xl">
        <div
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); void addFiles(event.dataTransfer.files); }}
          className={cx(
            "rounded-2xl bg-[#121215] shadow-[0_20px_60px_-30px_rgba(0,0,0,0.95)] transition-shadow duration-200",
            dragging && "shadow-[0_0_0_4px_rgba(255,255,255,0.04),0_20px_60px_-30px_rgba(0,0,0,0.95)]",
          )}
        >
          {attachments.length ? (
            <div className="flex flex-wrap gap-1.5 px-3 pt-3">
              {attachments.map((name) => (
                <span key={name} className="flex items-center gap-1.5 rounded-full bg-white/[0.055] py-1 pl-2.5 pr-1.5 text-[10.5px] text-[var(--muted)]">
                  <FileText size={11} />
                  <button type="button" onClick={() => onOpenFile(name)} className="max-w-[180px] truncate hover:text-[var(--ink)]">{name}</button>
                  <button type="button" aria-label={`Remove ${name}`} onClick={() => setAttachments((items) => items.filter((item) => item !== name))} className="grid size-4 place-items-center rounded-full hover:bg-white/10"><X size={10} /></button>
                </span>
              ))}
            </div>
          ) : null}

          <textarea
            ref={textarea}
            rows={1}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submit(); }
            }}
            placeholder="Ask anything…"
            className="ex-scroll block max-h-40 w-full resize-none bg-transparent px-3.5 pb-1 pt-3.5 text-[14px] leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--faint)]"
          />

          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <div className="flex items-center gap-0.5">
              <input ref={input} type="file" multiple className="hidden" onChange={(event) => { if (event.target.files) void addFiles(event.target.files); event.target.value = ""; }} />
              <button type="button" onClick={() => input.current?.click()} aria-label="Attach file" title="Attach file" className="grid size-8 place-items-center rounded-lg text-[var(--faint)] transition-colors hover:bg-white/[0.06] hover:text-[var(--ink)]"><Plus size={16} /></button>
              <button type="button" onClick={onCommands} aria-label="Commands" title="Commands" className="grid size-8 place-items-center rounded-lg text-[var(--faint)] transition-colors hover:bg-white/[0.06] hover:text-[var(--ink)]"><Slash size={14} /></button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPicker((value) => !value)}
                aria-haspopup="dialog"
                aria-expanded={picker}
                className="flex h-8 items-center gap-1.5 rounded-full bg-white/[0.045] px-2.5 text-[11.5px] text-[var(--muted)] transition-colors hover:bg-white/[0.08] hover:text-[var(--ink)]"
              >
                <span className="max-w-[150px] truncate">{providerName} {modelName}</span>
                <ChevronDown size={12} className={cx("shrink-0 transition-transform", picker && "rotate-180")} />
              </button>
              {busy ? (
                <button type="button" onClick={onStop} aria-label="Stop generating" className="grid size-8 place-items-center rounded-full bg-white/[0.1] text-[var(--ink)] transition-colors hover:bg-white/[0.16]"><Square size={12} fill="currentColor" /></button>
              ) : (
                <button type="button" onClick={() => void submit()} disabled={!text.trim()} aria-label="Send message" className="grid size-8 place-items-center rounded-full bg-[var(--ink)] text-[#0b0b0d] transition-[opacity,transform] hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-25"><ArrowUp size={15} strokeWidth={2.4} /></button>
              )}
            </div>
          </div>
        </div>

        <AnimatePresence>{picker ? <ModelPicker providers={providers} activeProvider={activeProvider} activeModel={activeModel} onClose={() => setPicker(false)} onSelect={onSelectModel} /> : null}</AnimatePresence>
        {dragging || uploading || error ? (
          <div className="pointer-events-none absolute inset-x-0 -bottom-5 flex justify-center">
            <span className="rounded-full bg-[var(--canvas)] px-2 text-[10px] text-[var(--faint)]">{dragging ? "Drop to attach" : uploading ? "Uploading…" : error}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
