import { Loader2, Mail } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import AuthCard from "../components/AuthCard";
import { api, ApiError } from "../lib/api";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/auth/forgot-password", { email });
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Is the API running?");
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <AuthCard>
        <div className="text-center">
          <div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-br from-pulse/20 to-trace/20 text-trace">
            <Mail size={30} />
          </div>
          <h1 className="text-2xl font-bold text-white">Check your inbox</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            If an account exists for <b className="text-white">{email}</b>, a password reset link is on its way.
            It expires in 1 hour.
          </p>
          <Link to="/login" className="mt-6 inline-block text-sm text-slate-500 hover:text-trace">← Back to sign in</Link>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard>
      <h1 className="text-2xl font-bold text-white">Forgot your password?</h1>
      <p className="mb-6 mt-1 text-sm text-slate-400">Enter your email and we'll send you a reset link.</p>
      <form onSubmit={submit} className="space-y-3.5">
        <input className="input" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        {error && <p className="rounded-lg border border-ember/20 bg-ember/5 p-3 text-sm text-ember">{error}</p>}
        <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-pulse via-electric to-trace py-3 font-semibold text-white transition hover:brightness-110 disabled:opacity-60">
          {busy && <Loader2 size={18} className="animate-spin" />} Send reset link
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-500">
        <Link to="/login" className="text-trace hover:underline">Back to sign in</Link>
      </p>
    </AuthCard>
  );
}