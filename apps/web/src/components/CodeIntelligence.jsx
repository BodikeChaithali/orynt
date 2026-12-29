import { motion } from "framer-motion";
import { Check, Copy, Cpu, Loader2, RefreshCw, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";
import SpotlightCard from "./SpotlightCard";

const KIND_STYLE = {
  function: "text-trace bg-trace/10",
  method: "text-trace bg-trace/10",
  class: "text-pulse bg-pulse/10",
  interface: "text-electric bg-electric/10",
  type: "text-electric bg-electric/10",
  enum: "text-electric bg-electric/10",
  constant: "text-lime bg-lime/10",
  variable: "text-slate-300 bg-white/5",
  namespace: "text-pulse bg-pulse/10",
};
const kindClass = (k) => KIND_STYLE[k] ?? "text-slate-300 bg-white/5";

/** Shows a symbol's real source lines, with the symbol's own range highlighted. */
export function CodeViewer({ repoId, symbol }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const ref = `${symbol.path}:${symbol.startLine}-${symbol.endLine}`;

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    const from = Math.max(1, symbol.startLine - 3);
    api
      .get(`/repos/${repoId}/code?path=${encodeURIComponent(symbol.path)}&start=${from}&end=${symbol.endLine + 3}`)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : "Could not load the code"));
    return () => { alive = false; };
  }, [repoId, symbol.id, symbol.path, symbol.startLine, symbol.endLine]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ref);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-mono text-sm font-semibold text-white">{symbol.qualifiedName}</p>
          {symbol.signature && <p className="mt-0.5 break-all font-mono text-[11px] text-slate-400">{symbol.signature}</p>}
          {symbol.doc && <p className="mt-1 text-xs text-slate-500">{symbol.doc}</p>}
        </div>
        <button onClick={copy} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white/5 px-2.5 py-1.5 font-mono text-[11px] text-slate-300 hover:bg-white/10">
          {copied ? <Check size={12} className="text-lime" /> : <Copy size={12} />} {ref}
        </button>
      </div>

      {error && <p className="rounded-lg border border-ember/20 bg-ember/5 p-3 text-sm text-ember">{error}</p>}
      {!data && !error && <div className="h-40 animate-pulse rounded-lg bg-white/5" />}
      {data && (
        <div className="max-h-[460px] overflow-auto rounded-lg bg-ink-950/70 py-2 font-mono text-xs leading-6">
          {data.lines.map((text, i) => {
            const n = data.startLine + i;
            const hot = n >= symbol.startLine && n <= symbol.endLine;
            return (
              <div key={n} className={`flex ${hot ? "bg-pulse/10" : ""}`}>
                <span className="w-12 shrink-0 select-none pr-3 text-right text-slate-600">{n}</span>
                <pre className={`m-0 whitespace-pre pr-4 ${hot ? "text-slate-200" : "text-slate-500"}`}>{text || " "}</pre>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function CodeIntelligence({ repo, onRebuild }) {
  const [intel, setIntel] = useState(null);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [symbols, setSymbols] = useState(null);
  const [selected, setSelected] = useState(null);
  const [rebuilding, setRebuilding] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.get(`/repos/${repo.id}/intel`).then(setIntel).catch(() => setIntel(null));
  }, [repo.id]);

  // debounced symbol search
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      const params = new URLSearchParams({ limit: "200" });
      if (q.trim()) params.set("q", q.trim());
      if (kind) params.set("kind", kind);
      api
        .get(`/repos/${repo.id}/symbols?${params}`)
        .then((r) => alive && setSymbols(r.symbols))
        .catch(() => alive && setSymbols([]));
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [repo.id, q, kind]);

  const rebuild = async () => {
    setRebuilding(true);
    setError(null);
    try {
      await onRebuild();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not start the analysis");
      setRebuilding(false);
    }
  };

  const analyzed = (repo.symbolCount ?? 0) > 0 || (repo.chunkCount ?? 0) > 0;

  return (
    <SpotlightCard className="p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-pulse/20 to-trace/20 text-trace"><Cpu size={20} /></div>
          <div>
            <h2 className="font-semibold text-white">Code intelligence</h2>
            <p className="text-xs text-slate-500">
              {(repo.symbolCount ?? 0).toLocaleString()} symbols · {(repo.chunkCount ?? 0).toLocaleString()} chunks · {(repo.importCount ?? 0).toLocaleString()} imports
              {intel && ` · ${intel.files.analyzed}/${intel.files.total} files analyzed`}
            </p>
          </div>
        </div>
        <button onClick={rebuild} disabled={rebuilding} className="inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2 text-sm font-medium text-white transition hover:bg-white/15 disabled:opacity-50">
          {rebuilding ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} {analyzed ? "Rebuild" : "Analyze now"}
        </button>
      </div>

      {error && <p className="mb-4 rounded-lg border border-ember/20 bg-ember/5 p-3 text-sm text-ember">{error}</p>}
      {repo.embeddingError && (
        <p className="mb-4 rounded-lg border border-yellow-400/20 bg-yellow-400/5 p-3 text-xs text-yellow-200">
          Semantic indexing is incomplete: {repo.embeddingError}
        </p>
      )}
      {intel?.errors?.length > 0 && (
        <div className="mb-4 rounded-lg border border-yellow-400/20 bg-yellow-400/5 p-3 text-xs text-yellow-200">
          {intel.errors.map((e) => (
            <p key={e.message}>{e.files} file{e.files === 1 ? "" : "s"}: {e.message}</p>
          ))}
        </div>
      )}

      {!analyzed ? (
        <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-slate-400">
          This repository has no extracted symbols yet. It may have no JavaScript, TypeScript or Python files, or it hasn't been analyzed. Click <b className="text-white">Analyze now</b>.
        </p>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input className="input !w-64 !py-2 !pl-9 text-sm" placeholder="Search symbols…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <button onClick={() => setKind("")} className={`rounded-full px-3 py-1 text-xs ${kind === "" ? "bg-white/15 text-white" : "bg-white/5 text-slate-400 hover:bg-white/10"}`}>all</button>
            {intel?.symbolKinds.map((k) => (
              <button key={k.kind} onClick={() => setKind(kind === k.kind ? "" : k.kind)} className={`rounded-full px-3 py-1 text-xs ${kind === k.kind ? "bg-white/15 text-white" : "bg-white/5 text-slate-400 hover:bg-white/10"}`}>
                {k.kind} <span className="text-slate-500">{k.count}</span>
              </button>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <div className="max-h-[520px] overflow-auto rounded-xl border border-white/5">
              {symbols === null && <div className="h-40 animate-pulse bg-white/5" />}
              {symbols?.length === 0 && <p className="p-6 text-center text-sm text-slate-500">No symbols match.</p>}
              {symbols?.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setSelected(s)}
                  className={`flex w-full items-center gap-3 border-t border-white/5 px-3 py-2 text-left transition first:border-t-0 hover:bg-white/[0.04] ${selected?.id === s.id ? "bg-pulse/10" : ""}`}
                >
                  <span className={`w-20 shrink-0 rounded-md px-2 py-0.5 text-center text-[10px] font-medium uppercase tracking-wide ${kindClass(s.kind)}`}>{s.kind}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-sm text-white">{s.qualifiedName}</span>
                    <span className="block truncate font-mono text-[11px] text-slate-500">{s.path}:{s.startLine}-{s.endLine}</span>
                  </span>
                </button>
              ))}
            </div>

            <div className="min-h-[200px] rounded-xl border border-white/5 p-4">
              {selected ? (
                <motion.div key={selected.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <CodeViewer repoId={repo.id} symbol={selected} />
                </motion.div>
              ) : (
                <p className="grid h-full min-h-[160px] place-items-center text-center text-sm text-slate-500">Select a symbol to see its exact source lines.</p>
              )}
            </div>
          </div>

          {intel?.packages?.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">External dependencies</p>
              <div className="flex flex-wrap gap-2">
                {intel.packages.map((p) => (
                  <span key={p.source} className="rounded-md border border-white/5 bg-white/[0.03] px-2.5 py-1 font-mono text-xs text-slate-300">
                    {p.source} <span className="text-slate-500">×{p.uses}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </SpotlightCard>
  );
}