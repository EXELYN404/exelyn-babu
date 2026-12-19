import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { FileText, Paperclip, Volume2, X } from "lucide-react";
import { useRef, useState } from "react";
import type { CommandInfo } from "../lib/types";
import { api } from "../lib/api";
import { AiComposerMinimal, type ComposerFile } from "./design-for-ai/ai-composer-minimal";
import { IconButton, Badge, cx } from "./ui";

function safeName(name: string) {
  return name.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").slice(0, 80) || "attachment.txt";
}

export function ComposerDock({
  busy, commands, files, onSend, onStop, onTts, onOpenFile,
}: {
  busy: boolean;
  commands: CommandInfo[];
  files: string[];
  onSend: (text: string, attachments: string[]) => Promise<void> | void;
  onStop: () => void;
  onTts: () => void;
  onOpenFile: (path: string) => void;
}) {
  const reduce = useReducedMotion();
  const input = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const composerFiles: ComposerFile[] = [
    ...attachments.map((name) => ({ id: name, name, detail: "Attached" })),
    ...files.slice(0, 80).map((name) => ({ id: name, name, detail: "Workspace file" })),
  ];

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
          setError("Binary preview is metadata-only; text files are uploaded to the workspace.");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed");
      }
    }
    setAttachments([...new Set(next)]);
    setUploading(false);
  };

  return (
    <div className="shrink-0 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2 sm:px-6 lg:px-10">
      <div className="mx-auto w-full max-w-[900px]">
        <AnimatePresence>
          {attachments.length ? (
            <motion.div initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} className="mb-2 flex flex-wrap gap-1.5">
              {attachments.map((name) => (
                <span key={name} className="flex items-center gap-1.5 rounded-full border border-[var(--hairline)] bg-white/[0.04] py-1 pl-2.5 pr-1.5 text-[10.5px] text-[var(--muted)]">
                  <FileText size={11} className="text-[#d9f99d]" /><button type="button" onClick={() => onOpenFile(name)} className="max-w-[220px] truncate font-mono hover:text-[var(--ink)]">{name}</button>
                  <button type="button" aria-label={`Remove ${name}`} onClick={() => setAttachments((items) => items.filter((item) => item !== name))} className="grid size-4 place-items-center rounded-full hover:bg-white/10"><X size={10} /></button>
                </span>
              ))}
            </motion.div>
          ) : null}
        </AnimatePresence>
        <div
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); void addFiles(event.dataTransfer.files); }}
          className={cx("relative rounded-[17px] transition-[box-shadow,border-color] duration-200", dragging && "ring-2 ring-[#d9f99d]/35")}
        >
          <AiComposerMinimal
            theme="dark"
            state={busy ? "generating" : "idle"}
            onStop={onStop}
            placeholder="Ask Exelyn to build, inspect, or explain…"
            commandList={commands.map((command) => ({ name: command.name, description: command.description }))}
            files={composerFiles}
            commands
            mentions
            maxRows={7}
            accent="#d9f99d"
            className="max-w-none"
            onSubmit={async (text) => { await onSend(text, attachments); setAttachments([]); }}
          />
          {dragging || uploading ? <div className="pointer-events-none absolute inset-x-0 -bottom-1 flex justify-center"><span className="rounded-full bg-[var(--canvas)] px-2 font-mono text-[8.5px] uppercase tracking-[0.12em] text-[var(--faint)]">{dragging ? "drop to attach" : "uploading…"}</span></div> : null}
        </div>
        <div className="mt-2 flex items-center justify-between px-1">
          <div className="flex items-center gap-1">
            <input ref={input} type="file" multiple className="hidden" onChange={(event) => { if (event.target.files) void addFiles(event.target.files); event.target.value = ""; }} />
            <IconButton label="Attach files" onClick={() => input.current?.click()}><Paperclip size={14} /></IconButton>
            <IconButton label="Read last answer aloud" onClick={onTts}><Volume2 size={14} /></IconButton>
            {error ? <span className="max-w-[320px] truncate font-mono text-[9.5px] text-[#fbbf24]">{error}</span> : <span className="hidden font-mono text-[9.5px] uppercase tracking-[0.1em] text-[var(--faint)] sm:inline">{busy ? "esc to stop" : "enter to send · shift+enter for newline"}</span>}
          </div>
          <Badge tone="neutral">{commands.length} commands</Badge>
        </div>
      </div>
    </div>
  );
}
