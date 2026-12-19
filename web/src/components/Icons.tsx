import { Bot, FileCode2, FileJson, FileText, Folder, FolderOpen } from "lucide-react";
import { fileColor } from "../lib/format";

export function FileGlyph({ name, open = false, size = 14 }: { name: string; open?: boolean; size?: number }) {
  const ext = name.split(".").pop()?.toLowerCase();
  const color = fileColor(name);
  const Icon = ext === "json" ? FileJson : /^(md|mdx|txt)$/.test(ext || "") ? FileText : FileCode2;
  return <Icon size={size} strokeWidth={1.7} style={{ color }} aria-hidden="true" />;
}

export function FolderGlyph({ open = false, size = 14 }: { open?: boolean; size?: number }) {
  const Icon = open ? FolderOpen : Folder;
  return <Icon size={size} strokeWidth={1.6} style={{ color: open ? "#d4d4d8" : "#8b8b95" }} aria-hidden="true" />;
}

export function AgentMark({ size = 26 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{
        display: "grid",
        width: size,
        height: size,
        placeItems: "center",
        borderRadius: 8,
        background: "linear-gradient(145deg, #232329, #101013)",
        boxShadow: "inset 0 0 0 0.5px rgba(255,255,255,.12)",
        color: "#f4f4f5",
      }}
    >
      <Bot size={Math.round(size * 0.52)} strokeWidth={1.7} />
    </span>
  );
}
