import { motion } from "framer-motion";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import GraphBackground from "../components/GraphBackground";
import Logo from "../components/Logo";
import { useAuth } from "../context/AuthContext";
import { ApiError } from "../lib/api";

export default function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get("token");
  const { verifyEmail } = useAuth();
  const nav = useNavigate();

  // The token is single-use, and React StrictMode runs effects twice in development.
  // The ref makes sure we only spend it once.
  const started = useRef(false);
  const [state, setState] = useState(token ? "loading" : "error");
  const [error, setError] = useState(token ? null : "This verification link is incomplete.");

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    verifyEmail(token)
      .then(() => {
        setState("done");
        setTimeout(() => nav("/dashboard", { replace: true }), 1800);
      })
      .catch((err) => {
        setState("error");
        setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      });
  }, [token, verifyEmail, nav]);

  return (
    <div className="relative grid min-h-screen place-items-center px-4">
      <GraphBackground className="z-0" />
      <motion.div
        initial={{ opacity: 0, y: 30, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        className="glass relative z-10 w-full max-w-md rounded-3xl p-8 text-center shadow-2xl shadow-pulse/10"
      >
        <Link to="/" className="mb-6 block text-left"><Logo /></Link>

        {state === "loading" && (
          <>
            <Loader2 size={40} className="mx-auto animate-spin text-trace" />
            <h1 className="mt-5 text-xl font-bold text-white">Verifying your email…</h1>
          </>
        )}

        {state === "done" && (
          <>
            <CheckCircle2 size={44} className="mx-auto text-lime" />
            <h1 className="mt-5 text-xl font-bold text-white">Email verified</h1>
            <p className="mt-2 text-sm text-slate-400">Taking you to your workspace…</p>
          </>
        )}

        {state === "error" && (
          <>
            <XCircle size={44} className="mx-auto text-ember" />
            <h1 className="mt-5 text-xl font-bold text-white">Couldn't verify your email</h1>
            <p className="mt-2 text-sm text-slate-400">{error}</p>
            <Link to="/login" className="mt-6 inline-block rounded-xl bg-white px-5 py-2.5 font-semibold text-ink-950 hover:bg-trace">
              Back to sign in
            </Link>
          </>
        )}
      </motion.div>
    </div>
  );
}