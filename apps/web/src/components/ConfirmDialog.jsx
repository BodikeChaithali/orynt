import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Loader2 } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";

/**
 * Reusable in-app confirmation dialog. Use this everywhere instead of window.confirm().
 *
 * Props:
 *  open, title, message, confirmLabel, danger (red styling), busy, error, onConfirm, onCancel
 */
export default function ConfirmDialog({
  open,
  title = "Are you sure?",
  message,
  confirmLabel = "Confirm",
  danger = false,
  busy = false,
  error = null,
  children,
  onConfirm,
  onCancel,
}) {
  // Escape closes the dialog (unless an action is running)
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === "Escape" && !busy && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onCancel]);

  // Rendered into document.body so a parent's transform can't break "fixed" positioning
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[60] grid place-items-center bg-ink-950/80 p-4 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => !busy && onCancel()}
        >
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            onClick={(e) => e.stopPropagation()}
            initial={{ opacity: 0, y: 24, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 320, damping: 28 }}
            className={`glass w-full max-w-md rounded-2xl p-6 shadow-2xl ${
              danger ? "shadow-ember/10" : "shadow-pulse/10"
            }`}
          >
            <div className="flex items-start gap-4">
              <div
                className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${
                  danger ? "bg-ember/10 text-ember" : "bg-pulse/10 text-pulse"
                }`}
              >
                <AlertTriangle size={22} />
              </div>
              <div className="min-w-0">
                <h2 id="confirm-title" className="text-lg font-bold text-white">{title}</h2>
                {message && <p className="mt-1.5 text-sm leading-relaxed text-slate-400">{message}</p>}
              </div>
            </div>

            {children && <div className="mt-4">{children}</div>}

            {error && (
              <p className="mt-4 rounded-lg border border-ember/20 bg-ember/5 p-3 text-sm text-ember">{error}</p>
            )}

            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={onCancel}
                disabled={busy}
                className="rounded-xl px-4 py-2.5 text-sm font-medium text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={onConfirm}
                disabled={busy}
                autoFocus
                className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition disabled:opacity-60 ${
                  danger
                    ? "bg-ember text-ink-950 hover:brightness-110"
                    : "bg-gradient-to-r from-pulse via-electric to-trace text-white hover:brightness-110"
                }`}
              >
                {busy && <Loader2 size={16} className="animate-spin" />}
                {confirmLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}