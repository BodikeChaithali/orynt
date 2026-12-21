import { motion } from "framer-motion";
import { Loader2, Mail } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import GraphBackground from "../components/GraphBackground";
import Logo from "../components/Logo";
import { useAuth } from "../context/AuthContext";
import { ApiError } from "../lib/api";

/** Shown after registering, or after trying to sign in with an unverified email. */
function CheckInbox({ email, initialCooldown, onBack }) {
  const { resendVerification } = useAuth();
  const [cooldown, setCooldown] = useState(initialCooldown);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  const resend = async () => {
    setBusy(true);
    setNote(null);
    try {
      await resendVerification(email);
      setNote("If your account is waiting for verification, a new link is on its way.");
      setCooldown(60);
    } catch (err) {
      setNote(err instanceof ApiError ? err.message : "Could not resend. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="text-center">
      <div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-br from-pulse/20 to-trace/20 text-trace">
        <Mail size={30} />
      </div>
      <h1 className="text-2xl font-bold text-white">Check your inbox</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">
        We sent a verification link to <b className="text-white">{email}</b>. Click it to activate your account.
        The link expires in 24 hours.
      </p>

      {note && <p className="mt-4 rounded-lg border border-trace/20 bg-trace/5 p-3 text-sm text-trace">{note}</p>}

      <button
        onClick={resend}
        disabled={busy || cooldown > 0}
        className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white/10 py-3 font-semibold text-white transition hover:bg-white/15 disabled:opacity-50"
      >
        {busy && <Loader2 size={18} className="animate-spin" />}
        {cooldown > 0 ? `Resend email in ${cooldown}s` : "Resend email"}
      </button>
      <button onClick={onBack} className="mt-4 text-sm text-slate-500 hover:text-trace">
        ← Back to sign in
      </button>
    </div>
  );
}

export default function Auth({ mode }) {
  const { user, login, register } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null); // { email, cooldown } → show the inbox screen

  if (user) return <Navigate to="/dashboard" replace />;

  const isLogin = mode === "login";
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const cleanEmail = () => form.email.trim().toLowerCase();

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (isLogin) {
        await login(form.email, form.password);
        nav("/dashboard");
      } else {
        await register(form.name, form.email, form.password);
        setPending({ email: cleanEmail(), cooldown: 60 });
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "EMAIL_NOT_VERIFIED") {
        setPending({ email: cleanEmail(), cooldown: 0 });
      } else if (err instanceof ApiError) {
        const detail = err.details ? Object.values(err.details).flat().join(" · ") : "";
        setError(detail || err.message);
      } else {
        setError("Something went wrong. Is the API running?");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative grid min-h-screen place-items-center px-4">
      <GraphBackground className="z-0" />
      <motion.div
        initial={{ opacity: 0, y: 30, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 200, damping: 24 }}
        className="glass relative z-10 w-full max-w-md rounded-3xl p-8 shadow-2xl shadow-pulse/10"
      >
        <Link to="/" className="mb-6 block"><Logo /></Link>

        {pending ? (
          <CheckInbox
            email={pending.email}
            initialCooldown={pending.cooldown}
            onBack={() => { setPending(null); nav("/login"); }}
          />
        ) : (
          <>
            <h1 className="text-2xl font-bold text-white">{isLogin ? "Welcome back" : "Create your account"}</h1>
            <p className="mb-6 mt-1 text-sm text-slate-400">
              {isLogin ? "Sign in to keep exploring." : "Start finding your way through codebases."}
            </p>

            <form onSubmit={submit} className="space-y-3.5">
              {!isLogin && <input className="input" placeholder="Your name" value={form.name} onChange={set("name")} required />}
              <input className="input" type="email" placeholder="Email" value={form.email} onChange={set("email")} required />
              <input className="input" type="password" placeholder="Password (min 8 characters)" value={form.password} onChange={set("password")} required />
              {isLogin && (
                <div className="text-right">
                  <Link to="/forgot-password" className="text-xs text-slate-500 hover:text-trace">Forgot password?</Link>
                </div>
              )}

              {error && (
                <motion.p initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="rounded-lg border border-ember/20 bg-ember/5 p-3 text-sm text-ember">
                  {error}
                </motion.p>
              )}

              <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-pulse via-electric to-trace py-3 font-semibold text-white transition hover:brightness-110 disabled:opacity-60">
                {busy && <Loader2 size={18} className="animate-spin" />}
                {isLogin ? "Sign in" : "Create account"}
              </button>
            </form>

            <p className="mt-6 text-center text-sm text-slate-500">
              {isLogin ? "New to Orynt? " : "Already have an account? "}
              <Link to={isLogin ? "/register" : "/login"} className="text-trace hover:underline">
                {isLogin ? "Create an account" : "Sign in"}
              </Link>
            </p>
          </>
        )}
      </motion.div>
    </div>
  );
}