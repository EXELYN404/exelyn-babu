import { useEffect, useMemo, useState } from "react";
import { FileExplorer, type ExplorerNode } from "./design-for-ai/data-file-explorer";
import { CodeBlock } from "./design-for-ai/devtools-code-block";
import { JsonInspector } from "./design-for-ai/devtools-json-inspector";
import { InlineAlert } from "./design-for-ai/feedback-inline-alert";
import { BreadcrumbFold } from "./design-for-ai/navigation-breadcrumb-fold";
import { api } from "../lib/api";
import { languageFor } from "../lib/format";

type Entry = { name: string; path: string; type: "file" | "dir"; size: number; mtime: number };
const SKIP = new Set(["node_modules", ".git", "dist", "build", ".next", ".cache", "coverage", ".turbo", "vendor"]);
const MAX_CHILDREN = 14;

export function FilesSurface({ theme }: { theme: "dark" | "light" }) {
  const [nodes, setNodes] = useState<ExplorerNode[]>([]);
  const [selected, setSelected] = useState("");
  const [path, setPath] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    api.files(".")
      .then(async (root) => {
        const entries = (root.entries || []).filter((entry) => !SKIP.has(entry.name)).sort(sortEntries);
        const tree: ExplorerNode[] = [];
        for (const entry of entries) {
          if (entry.type === "dir") {
            let children: ExplorerNode[] = [];
            try {
              const child = await api.files(entry.path);
              children = (child.entries || []).filter((item) => !SKIP.has(item.name)).sort(sortEntries).slice(0, MAX_CHILDREN).map(toNode);
            } catch { /* a folder can be unreadable; keep it visible */ }
            tree.push({ ...toNode(entry), children });
          } else tree.push(toNode(entry));
        }
        if (alive) setNodes(tree);
      })
      .catch((err: Error) => { if (alive) setError(err.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const openFile = async (node: ExplorerNode) => {
    setSelected(node.id);
    setPath(node.id);
    setError("");
    try {
      const file = await api.file(node.id);
      setContent(file.content);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not read the file"); setContent(""); }
  };

  const lines = useMemo(() => content.split("\n"), [content]);
  const isJson = path.toLowerCase().endsWith(".json");
  let parsed: unknown = null;
  if (isJson && content.trim()) {
    try { parsed = JSON.parse(content); } catch { parsed = null; }
  }
  const crumbs = path ? [{ label: "workspace", href: "#workspace" }, ...path.split("/").map((part, index, all) => ({ label: part, href: `#${all.slice(0, index + 1).join("/")}` }))] : [];

  return (
    <div className="grid min-w-0 gap-4 @2xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
      <div className="min-w-0 space-y-3">
        {crumbs.length ? <BreadcrumbFold items={crumbs} theme={theme} /> : null}
        {loading ? <InlineAlert title="Reading the workspace" description="Building the file tree from the local API." tone="info" theme={theme} /> : null}
        {error && !nodes.length ? <InlineAlert title="File tree unavailable" description={error} tone="warning" theme={theme} /> : null}
        {nodes.length ? (
          <FileExplorer
            title="workspace"
            nodes={nodes}
            selectedId={selected || undefined}
            onSelect={(node) => { if (node.kind === "file") void openFile(node); }}
            theme={theme}
          />
        ) : null}
      </div>
      <div className="min-w-0 space-y-3">
        {path ? (
          isJson && parsed ? <JsonInspector title={path.split("/").pop() || path} data={parsed as never} rootLabel={path.split("/").pop() || "json"} theme={theme} /> : (
            <CodeBlock
              files={[{ id: path, name: path.split("/").pop() || path, lines }]}
              file={path}
              theme={theme}
            />
          )
        ) : (
          <InlineAlert title="No file selected" description="Choose a file from the workspace tree. Folders expand in place; files open here." tone="info" theme={theme} />
        )}
        {error && path ? <InlineAlert title="Could not read file" description={error} tone="warning" theme={theme} /> : null}
      </div>
    </div>
  );
}

function toNode(entry: Entry): ExplorerNode {
  return {
    id: entry.path,
    name: entry.name,
    kind: entry.type === "dir" ? "folder" : "file",
    detail: entry.type === "dir" ? "folder" : `${Math.max(1, Math.round(entry.size / 1024))} kB · ${languageFor(entry.name)}`,
  };
}

function sortEntries(a: Entry, b: Entry) {
  if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
  return a.name.localeCompare(b.name);
}
