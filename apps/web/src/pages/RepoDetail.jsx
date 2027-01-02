import { motion } from "framer-motion";
import { ArrowLeft, Check, Pencil, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import AppShell from "../components/AppShell";
import CodeIntelligence from "../components/CodeIntelligence";
import CodeSearch from "../components/CodeSearch";
import DependencyGraph from "../components/DependencyGraph";
import LanguageBar from "../components/LanguageBar";
import SpotlightCard from "../components/SpotlightCard";
import StatusPill from "../components/StatusPill";
import { api, ApiError } from "../lib/api";
import { formatBytes, langColor } from "../lib/format";

function RenameTitle({ repo, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(repo.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const save = async (e) => {
    e.preventDefault();
    const name = value.trim();
    if (!name || name === repo.name) return setEditing(false);
    setBusy(true);
    setError(null);
    try {
      const r = await api.patch(`/repos/${repo.id}`, { name });
      onSaved(r.repo);
      setEditing(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not rename");
    } finally {
      setBusy(false);
    }
  };

  if (!editing) {
    return (
      <div className="group flex items-center gap-2">
        <h1 className="text-3xl font-bold text-white">{repo.name}</h1>
        <button
          onClick={() => { setValue(repo.name); setError(null); setEditing(true); }}
          title="Rename"
          className="rounded-lg p-1.5 text-slate-500 transition hover:bg-white/5 hover:text-trace focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
        >
          <Pencil size={16} />
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={save} className="flex flex-wrap items-center gap-2">
      <input className="input !w-72 !py-2 text-lg" value={value} onChange={(e) => setValue(e.target.value)} maxLength={100} autoFocus />
      <button disabled={busy} title="Save" className="rounded-lg bg-lime/10 p-2 text-lime hover:bg-lime/20 disabled:opacity-50"><Check size={16} /></button>
      <button type="button" onClick={() => setEditing(false)} title="Cancel" className="rounded-lg p-2 text-slate-400 hover:bg-white/5"><X size={16} /></button>
      {error && <span className="text-sm text-ember">{error}</span>}
    </form>
  );
}

export default function RepoDetail() {
  const { id } = useParams();
  const [repo, setRepo] = useState(null);
  const [files, setFiles] = useState([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    let timer;

    const tick = async () => {
      try {
        const { repo } = await api.get(`/repos/${id}`);
        if (!alive) return;
        setRepo(repo);
        if (repo.status === "ready") {
          const r = await api.get(`/repos/${id}/files?limit=5000`);
          if (alive) setFiles(r.files);
          return;
        }
        if (repo.status !== "failed") timer = window.setTimeout(tick, 1500);
      } catch (e) {
        if (alive) setError(e instanceof ApiError ? e.message : "Failed to load repository");
      }
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [id, reloadKey]);

  // Starts a re-analysis, then restarts polling so progress shows live
  const rebuild = async () => {
    await api.post(`/repos/${id}/reanalyze`);
    setFiles([]);
    setReloadKey((k) => k + 1);
  };

  // Starts semantic indexing in the worker, then restarts polling so progress shows live
  const startEmbedding = async () => {
    await api.post(`/repos/${id}/embed`);
    setFiles([]);
    setReloadKey((k) => k + 1);
  };

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return files.filter((f) => f.path.toLowerCase().includes(q)).slice(0, 300);
  }, [files, search]);

  const inProgress = repo && repo.status !== "ready" && repo.status !== "failed";

  return (
    <AppShell>
      <Link to="/dashboard" className="mb-6 inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-trace">
        <ArrowLeft size={16} /> All repositories
      </Link>

      {error && <p className="text-ember">{error}</p>}
      {!repo && !error && <div className="h-40 animate-pulse rounded-2xl bg-white/5" />}

      {repo && (
        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
          <div className="flex flex-wrap items-center gap-4">
            <RenameTitle key={repo.name} repo={repo} onSaved={setRepo} />
            <StatusPill status={repo.status} />
          </div>

          {inProgress && (
            <div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
                <motion.div className="bar-shimmer h-full rounded-full" animate={{ width: `${Math.max(repo.progress, 6)}%` }} transition={{ duration: 0.6 }} />
              </div>
              <p className="mt-2 text-xs text-slate-500">Building code intelligence… {repo.progress}%</p>
            </div>
          )}

          {repo.status === "failed" && <p className="rounded-xl border border-ember/20 bg-ember/5 p-4 text-ember">{repo.error}</p>}

          {repo.status === "ready" && (
            <>
              <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {[
                  ["Files indexed", repo.fileCount.toLocaleString()],
                  ["Source size", formatBytes(repo.totalBytes)],
                  ["Symbols", (repo.symbolCount ?? 0).toLocaleString()],
                  ["Chunks", (repo.chunkCount ?? 0).toLocaleString()],
                  ["Commit", repo.commitSha ? repo.commitSha.slice(0, 7) : "—"],
                ].map(([k, v]) => (
                  <SpotlightCard key={k} className="p-5">
                    <p className="text-sm text-slate-500">{k}</p>
                    <p className="mt-1 font-mono text-2xl font-semibold text-white">{v}</p>
                  </SpotlightCard>
                ))}
              </div>

              <SpotlightCard className="p-6">
                <h2 className="mb-4 font-semibold text-white">Language breakdown</h2>
                <LanguageBar stats={repo.languageStats} showLegend />
              </SpotlightCard>

              <DependencyGraph repo={repo} />
              <CodeSearch repo={repo} onEmbed={startEmbedding} />
              <CodeIntelligence repo={repo} onRebuild={rebuild} />

              <SpotlightCard className="p-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-semibold text-white">File inventory</h2>
                  <div className="relative">
                    <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input className="input !py-2 !pl-9 text-sm" placeholder="Filter files…" value={search} onChange={(e) => setSearch(e.target.value)} />
                  </div>
                </div>
                <div className="max-h-[420px] overflow-auto rounded-lg pr-1">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="sticky top-0 bg-ink-800 text-slate-500">
                      <tr><th className="p-2.5 font-medium">Path</th><th className="p-2.5 text-right font-medium">Lines</th><th className="p-2.5 text-right font-medium">Size</th></tr>
                    </thead>
                    <tbody>
                      {filtered.map((f) => (
                        <tr key={f.path} className="border-t border-white/5 hover:bg-white/[0.03]">
                          <td className="p-2.5 text-slate-300">
                            <span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: langColor(f.language) }} />
                            {f.path}
                          </td>
                          <td className="p-2.5 text-right text-slate-500">{f.lineCount}</td>
                          <td className="p-2.5 text-right text-slate-500">{formatBytes(f.sizeBytes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-xs text-slate-600">Showing {filtered.length} of {files.length} files</p>
              </SpotlightCard>

              <div className="rounded-2xl border border-dashed border-pulse/30 bg-pulse/5 p-6 text-sm text-slate-400">
                🧠 <b className="text-pulse">Next up:</b> an AI assistant that answers questions about this codebase, citing exact files and lines.
              </div>
            </>
          )}
        </motion.div>
      )}
    </AppShell>
  );
}