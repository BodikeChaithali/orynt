import { AnimatePresence, motion } from "framer-motion";
import { FileArchive, Loader2, UploadCloud, X } from "lucide-react";
import GithubIcon from "./GithubIcon";
import { useRef, useState } from "react";
import { api, ApiError } from "../lib/api";

export default function ImportModal({ onClose, onCreated }) {
  const [tab, setTab] = useState("github");
  const [url, setUrl] = useState("");
  const [branch, setBranch] = useState("");
  const [file, setFile] = useState(null);
  const [name, setName] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const inputRef = useRef(null);

  const pick = (f) => {
    if (!f) return;
    if (!/\.zip$/i.test(f.name)) return setError("Please choose a .zip file");
    setError(null);
    setFile(f);
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (tab === "github") {
        await api.post("/repos/github", { url, branch: branch.trim() || undefined });
      } else {
        if (!file) throw new Error("Choose a ZIP file first");
        const fd = new FormData();
        fd.append("archive", file);
        if (name.trim()) fd.append("name", name.trim());
        await api.postForm("/repos/zip", fd);
      }
      onCreated();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const detail = err.details ? Object.values(err.details).flat().join(" · ") : "";
        setError(detail || err.message);
      } else setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      className="fixed inset-0 z-50 grid place-items-center bg-ink-950/80 p-4 backdrop-blur-sm"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, y: 30, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 20 }}
        transition={{ type: "spring", stiffness: 300, damping: 28 }}
        className="glass w-full max-w-lg rounded-2xl p-6 shadow-2xl shadow-pulse/10"
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-xl font-bold text-white">Import a repository</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-white"><X size={18} /></button>
        </div>

        <div className="relative mb-5 grid grid-cols-2 rounded-xl bg-ink-950/60 p-1">
          {["github", "zip"].map((t) => (
            <button
              key={t} type="button" onClick={() => { setTab(t); setError(null); }}
              className={`relative z-10 flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition ${tab === t ? "text-white" : "text-slate-500"}`}
            >
              {tab === t && (
                <motion.span layoutId="tab-pill" className="absolute inset-0 -z-10 rounded-lg bg-white/10" transition={{ type: "spring", stiffness: 400, damping: 32 }} />
              )}
              {t === "github" ? <GithubIcon size={16} /> : <FileArchive size={16} />}
              {t === "github" ? "GitHub" : "ZIP upload"}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="space-y-4">
          <AnimatePresence mode="wait">
            {tab === "github" ? (
              <motion.div key="gh" initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12 }} className="space-y-3">
                <input className="input font-mono text-sm" placeholder="https://github.com/owner/repo" value={url} onChange={(e) => setUrl(e.target.value)} required />
                <input className="input font-mono text-sm" placeholder="Branch (optional, defaults to main branch)" value={branch} onChange={(e) => setBranch(e.target.value)} />
                <p className="text-xs text-slate-500">Public repositories only for now. Private repo support (GitHub OAuth) comes later.</p>
              </motion.div>
            ) : (
              <motion.div key="zip" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} className="space-y-3">
                <div
                  onClick={() => inputRef.current?.click()}
                  onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files[0]); }}
                  className={`cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition ${dragging ? "border-trace bg-trace/5" : "border-white/10 hover:border-white/25"}`}
                >
                  <UploadCloud className={`mx-auto mb-2 ${dragging ? "text-trace" : "text-slate-500"}`} size={30} />
                  <p className="text-sm text-slate-300">{file ? file.name : "Drop a .zip here or click to browse"}</p>
                  {file && <p className="mt-1 text-xs text-slate-500">{(file.size / 1024 / 1024).toFixed(1)} MB</p>}
                  <input ref={inputRef} type="file" accept=".zip" hidden onChange={(e) => pick(e.target.files?.[0])} />
                </div>
                <input className="input text-sm" placeholder="Display name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
              </motion.div>
            )}
          </AnimatePresence>

          {error && <p className="rounded-lg border border-ember/20 bg-ember/5 p-3 text-sm text-ember">{error}</p>}

          <button
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-pulse via-electric to-trace py-3 font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
          >
            {busy && <Loader2 size={18} className="animate-spin" />}
            {busy ? "Sending to the pipeline…" : "Start indexing"}
          </button>
        </form>
      </motion.div>
    </motion.div>
  );
}