export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

export function timeAgo(iso) {
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

const COLORS = {
  TypeScript: "#3b82f6", JavaScript: "#facc15", Python: "#22c55e", Java: "#f97316",
  Go: "#22d3ee", Rust: "#fb923c", Ruby: "#ef4444", PHP: "#8b5cf6", "C++": "#ec4899",
  C: "#94a3b8", "C#": "#a855f7", HTML: "#f43f5e", CSS: "#38bdf8", SCSS: "#f472b6",
  JSON: "#64748b", Markdown: "#cbd5e1", YAML: "#fbbf24", Shell: "#a3e635",
  SQL: "#2dd4bf", Dockerfile: "#0ea5e9", Vue: "#34d399", Svelte: "#fb7185", Other: "#475569",
};

export function langColor(lang) {
  if (COLORS[lang]) return COLORS[lang];
  let h = 0;
  for (const ch of lang) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 70% 60%)`;
}