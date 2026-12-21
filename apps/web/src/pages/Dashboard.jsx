import { AnimatePresence, motion } from "framer-motion";
import { Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import AppShell from "../components/AppShell";
import ImportModal from "../components/ImportModal";
import RepoCard from "../components/RepoCard";
import SystemStatus from "../components/SystemStatus";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";

export default function Dashboard() {
  const { user } = useAuth();
  const [repos, setRepos] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get("/repos");
      setRepos(r.repos);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Poll fast while anything is being processed, slow otherwise
  const busy = repos.some((r) => r.status !== "ready" && r.status !== "failed");
  useEffect(() => {
    const id = setInterval(load, busy ? 1500 : 15000);
    return () => clearInterval(id);
  }, [busy, load]);

  const remove = async (id) => {
    await api.del(`/repos/${id}`);
    setRepos((rs) => rs.filter((r) => r.id !== id));
  };

  return (
    <AppShell>
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="mb-10 flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="mb-1 font-mono text-sm text-trace">~/workspace</p>
          <h1 className="text-3xl font-bold text-white">Welcome back, {user?.name.split(" ")[0]}</h1>
          <div className="mt-4"><SystemStatus /></div>
        </div>
        <button
          onClick={() => setOpen(true)}
          className="group inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-pulse via-electric to-trace px-5 py-3 font-semibold text-white transition hover:brightness-110"
        >
          <Plus size={18} className="transition group-hover:rotate-90" /> Import repository
        </button>
      </motion.div>

      {loaded && repos.length === 0 ? (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="glass rounded-3xl py-20 text-center">
          <div className="mx-auto mb-5 grid h-16 w-16 animate-float place-items-center rounded-2xl bg-gradient-to-br from-pulse/20 to-trace/20 text-3xl">🧭</div>
          <h2 className="text-xl font-semibold text-white">No repositories yet</h2>
          <p className="mx-auto mt-2 max-w-sm text-slate-400">Import a GitHub repo or upload a ZIP and Orynt will start mapping it.</p>
          <button onClick={() => setOpen(true)} className="mt-6 rounded-xl bg-white px-5 py-2.5 font-semibold text-ink-950 hover:bg-trace">Import your first repo</button>
        </motion.div>
      ) : (
        <motion.div layout className="grid gap-5 md:grid-cols-2">
          <AnimatePresence>
            {repos.map((r) => <RepoCard key={r.id} repo={r} onDelete={remove} onChanged={load} />)}
          </AnimatePresence>
        </motion.div>
      )}

      <AnimatePresence>
        {open && <ImportModal onClose={() => setOpen(false)} onCreated={load} />}
      </AnimatePresence>
    </AppShell>
  );
}