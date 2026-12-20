const MAP = {
  queued:     { label: "Queued",     cls: "text-slate-300 bg-slate-500/10 border-slate-500/30", pulse: true },
  cloning:    { label: "Cloning",    cls: "text-trace bg-trace/10 border-trace/30", pulse: true },
  extracting: { label: "Extracting", cls: "text-trace bg-trace/10 border-trace/30", pulse: true },
  scanning:   { label: "Scanning",   cls: "text-pulse bg-pulse/10 border-pulse/30", pulse: true },
  parsing:    { label: "Parsing",    cls: "text-pulse bg-pulse/10 border-pulse/30", pulse: true },
  indexing:   { label: "Indexing",   cls: "text-pulse bg-pulse/10 border-pulse/30", pulse: true },
  ready:      { label: "Ready",      cls: "text-lime bg-lime/10 border-lime/30", pulse: false },
  failed:     { label: "Failed",     cls: "text-ember bg-ember/10 border-ember/30", pulse: false },
};

export default function StatusPill({ status }) {
  const s = MAP[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${s.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full bg-current ${s.pulse ? "animate-ping" : ""}`} />
      {s.label}
    </span>
  );
}