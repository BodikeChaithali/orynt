import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AuthCard from "../components/AuthCard";
import { api, ApiError } from "../lib/api";

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);

  if (!token) {
    return (
      <AuthCard>
        <div className="text-center">
          <XCircle size={44} className="mx-auto text-ember" />
          <h1 className="mt-5 text-xl font-bold text-white">This reset link is incomplete</h1>
          <Link to="/forgot-password" className="mt-6 inline-block rounded-xl bg-white px-5 py-2.5 font-semibold text-ink-950 hover:bg-trace">
            Request a new link
          </Link>
        </div>
      </AuthCard>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    if (password !== confirm) return setError("The two passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      await api.post("/auth/reset-password", { token, password });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError) {
        const detail = err.details ? Object.values(err.details).flat().join(" · ") : "";
        setError(detail || err.message);
      } else setError("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <AuthCard>
        <div className="text-center">
          <CheckCircle2 size={44} className="mx-auto text-lime" />
          <h1 className="mt-5 text-xl font-bold text-white">Password updated</h1>
          <p className="mt-2 text-sm text-slate-400">Every device was signed out. Sign in with your new password.</p>
          <Link to="/login" className="mt-6 inline-block rounded-xl bg-white px-5 py-2.5 font-semibold text-ink-950 hover:bg-trace">Sign in</Link>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard>
      <h1 className="text-2xl font-bold text-white">Choose a new password</h1>
      <p className="mb-6 mt-1 text-sm text-slate-400">Use at least 8 characters.</p>
      <form onSubmit={submit} className="space-y-3.5">
        <input className="input" type="password" autoComplete="new-password" placeholder="New password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
        <input className="input" type="password" autoComplete="new-password" placeholder="Confirm new password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        {error && <p className="rounded-lg border border-ember/20 bg-ember/5 p-3 text-sm text-ember">{error}</p>}
        <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-pulse via-electric to-trace py-3 font-semibold text-white transition hover:brightness-110 disabled:opacity-60">
          {busy && <Loader2 size={18} className="animate-spin" />} Update password
        </button>
      </form>
    </AuthCard>
  );
}