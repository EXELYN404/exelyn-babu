import type { ReactNode } from "react";
import { CodeBlock } from "../affectui/code-block";

function Inline({ text, onOpenFile }: { text: string; onOpenFile?: (path: string) => void }) {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g).filter(Boolean);
  return (
    <>
      {tokens.map((token, index) => {
        if (token.startsWith("**") && token.endsWith("**")) return <strong key={index} style={{ fontWeight: 600, color: "var(--ink)" }}>{token.slice(2, -2)}</strong>;
        if (token.startsWith("`") && token.endsWith("`")) return <code key={index} style={{ borderRadius: 5, background: "rgba(255,255,255,.06)", padding: "1px 5px", fontFamily: "var(--font-mono)", fontSize: "0.88em", color: "#e4e4e7" }}>{token.slice(1, -1)}</code>;
        const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (link) return <button key={index} type="button" onClick={() => onOpenFile?.(link[2])} style={{ border: 0, background: "none", padding: 0, color: "#93c5fd", textDecoration: "underline", textUnderlineOffset: 2, cursor: "pointer" }}>{link[1]}</button>;
        return <span key={index}>{token}</span>;
      })}
    </>
  );
}

export function Markdown({ text, onOpenFile }: { text: string; onOpenFile?: (path: string) => void }) {
  const parts = String(text || "").split(/(```[\s\S]*?```)/g).filter(Boolean);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 14, lineHeight: 1.68, letterSpacing: "-0.006em", color: "#d7d7dc" }}>
      {parts.map((part, index) => {
        const fence = part.match(/^```([\w.+-]*)\n([\s\S]*?)```$/);
        if (fence) {
          const language = fence[1] || "text";
          return <CodeBlock key={index} code={fence[2].replace(/\n$/, "")} language={language} filename={`snippet.${language === "text" ? "txt" : language}`} maxHeight={320} />;
        }
        return part.split(/\n{2,}/).filter(Boolean).map((paragraph, pIndex) => (
          <p key={`${index}-${pIndex}`} style={{ margin: 0, whiteSpace: "pre-wrap" }}>
            <Inline text={paragraph} onOpenFile={onOpenFile} />
          </p>
        ));
      })}
    </div>
  );
}

export function PlainText({ children }: { children: ReactNode }) {
  return <div style={{ whiteSpace: "pre-wrap", fontSize: 14, lineHeight: 1.68, color: "#d7d7dc" }}>{children}</div>;
}
