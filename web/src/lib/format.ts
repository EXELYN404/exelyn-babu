export function relativeTime(value: string | number) {
  const time = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const diff = Math.max(0, Date.now() - time);
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

export function clockTime(value?: number) {
  if (!value) return "";
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function uptime(seconds = 0) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

const FILE_COLORS: Record<string, string> = {
  ts: "#7cb4ff",
  tsx: "#67e8f9",
  js: "#a1a1aa",
  jsx: "#a1a1aa",
  json: "#a1a1aa",
  md: "#c4b5fd",
  mdx: "#c4b5fd",
  css: "#f0abfc",
  scss: "#f0abfc",
  html: "#a1a1aa",
  py: "#5eead4",
  rs: "#a1a1aa",
  go: "#67e8f9",
  sh: "#57d68b",
  yml: "#a1a1aa",
  yaml: "#a1a1aa",
  toml: "#a1a1aa",
  glb: "#f0abfc",
  gltf: "#f0abfc",
  png: "#c4b5fd",
  jpg: "#c4b5fd",
  svg: "#a1a1aa",
  lock: "#71717a",
  wasm: "#c4b5fd",
};

export function fileColor(name: string) {
  const ext = name.split(".").pop()?.toLowerCase() || "";
  return FILE_COLORS[ext] || "#a1a1aa";
}

export function languageFor(name: string) {
  const ext = name.split(".").pop()?.toLowerCase() || "";
  if (["ts", "tsx", "js", "jsx", "json", "bash", "sh", "py", "python", "css", "html", "md", "yml", "yaml"].includes(ext)) return ext;
  return "text";
}
