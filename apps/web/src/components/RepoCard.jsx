import { motion } from "framer-motion";
import { FileArchive, RefreshCw, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { useState } from "react";
import { Link } from "react-router-dom";
import { formatBytes, timeAgo } from "../lib/format";
import ConfirmDialog from "./ConfirmDialog";
import GithubIcon from "./GithubIcon";
import LanguageBar from "./LanguageBar";
import SpotlightCard from "./SpotlightCard";
import StatusPill from "./StatusPill";

export default function RepoCard({ repo, onDelete, onChanged }) {
  const inProgress = repo.status !== "ready" && repo.status !== "failed";
  const Icon = repo.sourceType === "github" ? GithubIcon : FileArchive;

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const canSync = repo.sourceType === "github" && (repo.status === "ready" || repo.status === "failed");

  const resync = async () => {
    setSyncing(true);
    try {
      await api.post(`/repos/${repo.id}/reindex`);
    } catch {
      /* the reload below shows the real state */
    } finally {
      setSyncing(false);
      onChanged?.();
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDelete(repo.id); // the card disappears once the parent removes it
    } catch (err) {
      setDeleteError(err?.message || "Could not delete this repository. Please try again.");
      setDeleting(false);
    }
  };

  const closeDialog = () => {
    if (deleting) return;
    setConfirming(false);
    setDeleteError(null);
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94 }}
      transition={{ type: "spring", stiffness: 260, damping: 26 }}
    >
      <SpotlightCard className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/5 text-trace">
              <Icon size={20} />
            </div>
            <div className="min-w-0">
              <Link to={`/repos/${repo.id}`} className="block truncate font-semibold text-white hover:text-trace">
                {repo.name}
              </Link>
              <p className="truncate font-mono text-xs text-slate-500">
                {repo.sourceType === "github"
                  ? `${repo.branch ?? "default branch"}${repo.commitSha ? " @ " + repo.commitSha.slice(0, 7) : ""}`
                  : "uploaded archive"}
              </p>
            </div>
          </div>
          <StatusPill status={repo.status} />
        </div>

        {inProgress && (
          <div className="mt-5">
            <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
              <motion.div
                className="bar-shimmer h-full rounded-full"
                animate={{ width: `${Math.max(repo.progress, 6)}%` }}
                transition={{ duration: 0.6 }}
              />
            </div>
            <p className="mt-2 text-xs text-slate-500">Building code intelligence… {repo.progress}%</p>
          </div>
        )}

        {repo.status === "failed" && (
          <p className="mt-4 rounded-lg border border-ember/20 bg-ember/5 p-3 text-xs text-ember">{repo.error}</p>
        )}

        {repo.status === "ready" && (
          <div className="mt-5">
            <div className="mb-3 flex gap-5 text-sm">
              <span><b className="text-white">{repo.fileCount.toLocaleString()}</b> <span className="text-slate-500">files</span></span>
              <span><b className="text-white">{formatBytes(repo.totalBytes)}</b> <span className="text-slate-500">source</span></span>
              <span><b className="text-white">{(repo.symbolCount ?? 0).toLocaleString()}</b> <span className="text-slate-500">symbols</span></span>
            </div>
            <LanguageBar stats={repo.languageStats} />
          </div>
        )}

        <div className="mt-5 flex items-center justify-between border-t border-white/5 pt-3 text-xs text-slate-500">
          <span>{timeAgo(repo.createdAt)}</span>
          <div className="flex items-center gap-1">
            {canSync && (
              <button
                onClick={resync}
                disabled={syncing}
                title="Pull the latest commits and re-index"
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition hover:bg-trace/10 hover:text-trace disabled:opacity-50"
              >
                <RefreshCw size={13} className={syncing ? "animate-spin" : ""} /> Re-sync
              </button>
            )}
            <button
              onClick={() => setConfirming(true)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition hover:bg-ember/10 hover:text-ember"
            >
              <Trash2 size={13} /> Delete
            </button>
          </div>
        </div>
      </SpotlightCard>

      <ConfirmDialog
        open={confirming}
        danger
        busy={deleting}
        error={deleteError}
        title="Delete this repository?"
        message={`"${repo.name}" and all of its indexed data will be permanently removed. This can't be undone.`}
        confirmLabel={deleting ? "Deleting…" : "Delete"}
        onConfirm={confirmDelete}
        onCancel={closeDialog}
      />
    </motion.div>
  );
}