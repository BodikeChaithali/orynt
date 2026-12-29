import { Loader2, Search, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";
import { CodeViewer } from "./CodeIntelligence";
import SpotlightCard from "./SpotlightCard";

const MODES = [
  ["hybrid", "Hybrid"],
  ["keyword", "Keyword"],
  ["semantic", "Semantic"],
];

const SOURCE_STYLE = {
  keyword: "bg-trace/10 text-trace",
  semantic: "bg-pulse/10 text-pulse",
};

export default function CodeSearch({ repo, onEmbed }) {
  const [q, setQ] = useState("");
  const [mode, setMode] = useState("hybrid");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(null);
  const [starting, setStarting] = useState(false);

  // debounced search; `alive` ignores answers that arrive after a newer query was typed
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      const params = new URLSearchParams({ q: text, mode, limit: "15" });
      api
        .get(`/repos/${repo.id}/hybrid-search?${params}`)
        .then((d) => { if (alive) { setData(d); setError(null); setSelected(null); } })
        .catch((e) => { if (alive) { setData(null); setError(e instanceof ApiError ? e : new ApiError(0, "Search failed")); } })
        .finally(() => { if (alive) setLoading(false); });
    }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [repo.id, q, mode]);

  const notEmbedded = data?.semantic?.code === "NOT_EMBEDDED" || error?.code === "NOT_EMBEDDED";

  const startEmbedding = async () => {
    setStarting(true);
    try {
      await onEmbed();
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, "Could not start semantic indexing"));
      setStarting(false);
    }
  };

  return (
    <SpotlightCard className="p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-pulse/20 to-trace/20 text-trace"><Sparkles size={20} /></div>
          <div>
            <h2 className="font-semibold text-white">Search code</h2>
            <p className="text-xs text-slate-500">
              {(repo.embeddedCount ?? 0).toLocaleString()} of {(repo.chunkCount ?? 0).toLocaleString()} chunks have semantic vectors
            </p>
          </div>
        </div>
        <div className="flex rounded-xl bg-ink-950/60 p-1">
          {MODES.map(([value, label]) => (
            <button
              key={value}
              onClick={() => setMode(value)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${mode === value ? "bg-white/10 text-white" : "text-slate-500 hover:text-slate-300"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="relative">
        <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
        <input
          className="input !pl-10"
          placeholder='Try "where is the user authenticated" or "chargeCard"…'
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {loading && <Loader2 size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-trace" />}
      </div>

      {data && !data.semantic.used && mode === "hybrid" && (
        <p className="mt-3 rounded-lg border border-yellow-400/20 bg-yellow-400/5 p-3 text-xs text-yellow-200">
          Showing keyword results only. Semantic search is off: {data.semantic.reason}
        </p>
      )}
      {notEmbedded && (
        <button
          onClick={startEmbedding}
          disabled={starting}
          className="mt-3 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-pulse via-electric to-trace px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
        >
          {starting && <Loader2 size={15} className="animate-spin" />} Start semantic indexing
        </button>
      )}
      {error && !notEmbedded && <p className="mt-3 rounded-lg border border-ember/20 bg-ember/5 p-3 text-sm text-ember">{error.message}</p>}

      {data && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="max-h-[520px] overflow-auto rounded-xl border border-white/5">
            <p className="border-b border-white/5 px-3 py-2 text-[11px] text-slate-500">
              {data.results.length} result{data.results.length === 1 ? "" : "s"} in {data.tookMs} ms
            </p>
            {data.results.length === 0 && <p className="p-6 text-center text-sm text-slate-500">Nothing found. Try different words.</p>}
            {data.results.map((r) => (
              <button
                key={r.id}
                onClick={() => setSelected(r)}
                className={`block w-full border-t border-white/5 px-3 py-2.5 text-left transition first:border-t-0 hover:bg-white/[0.04] ${selected?.id === r.id ? "bg-pulse/10" : ""}`}
              >
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-sm text-white">{r.title}</span>
                  {r.sources.map((s) => (
                    <span key={s} className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${SOURCE_STYLE[s]}`}>{s}</span>
                  ))}
                </span>
                <span className="block truncate font-mono text-[11px] text-slate-500">{r.reference}</span>
                {r.matches[0] && (
                  <span className="mt-1 block truncate font-mono text-[11px] text-slate-400">
                    <span className="text-slate-600">{r.matches[0].line} │ </span>{r.matches[0].text}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="min-h-[200px] rounded-xl border border-white/5 p-4">
            {selected ? (
              <CodeViewer
                repoId={repo.id}
                symbol={{ id: selected.id, path: selected.path, startLine: selected.startLine, endLine: selected.endLine, qualifiedName: selected.title, signature: null, doc: null }}
              />
            ) : (
              <p className="grid h-full min-h-[160px] place-items-center text-center text-sm text-slate-500">Select a result to see its exact source lines.</p>
            )}
          </div>
        </div>
      )}
    </SpotlightCard>
  );
}