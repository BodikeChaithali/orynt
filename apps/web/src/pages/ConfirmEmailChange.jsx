import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AuthCard from "../components/AuthCard";
import { useAuth } from "../context/AuthContext";
import { api, ApiError } from "../lib/api";

export default function ConfirmEmailChange() {
  const [params] = useSearchParams();
  const token = params.get("token");
  const { refresh, user } = useAuth();

  // The token is single-use and StrictMode runs effects twice in development, so spend it only once
  const started = useRef(false);
  const [state, setState] = useState(token ? "loading" : "error");
  const [message, setMessage] = useState(token ? null : "This confirmation link is incomplete.");

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    api
      .post("/auth/confirm-email-change", { token })
      .then(async (r) => {
        setMessage(r.email);
        await refresh(); // picks up the new email if this browser is signed in
        setState("done");
      })
      .catch((err) => {
        setState("error");
        setMessage(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      });
  }, [token, refresh]);

  return (
    <AuthCard>
      <div className="text-center">
        {state === "loading" && (
          <>
            <Loader2 size={40} className="mx-auto animate-spin text-trace" />
            <h1 className="mt-5 text-xl font-bold text-white">Confirming your new email…</h1>
          </>
        )}
        {state === "done" && (
          <>
            <CheckCircle2 size={44} className="mx-auto text-lime" />
            <h1 className="mt-5 text-xl font-bold text-white">Email updated</h1>
            <p className="mt-2 text-sm text-slate-400">
              You now sign in with <b className="text-white">{message}</b>.
            </p>
            <Link to={user ? "/settings" : "/login"} className="mt-6 inline-block rounded-xl bg-white px-5 py-2.5 font-semibold text-ink-950 hover:bg-trace">
              {user ? "Back to settings" : "Sign in"}
            </Link>
          </>
        )}
        {state === "error" && (
          <>
            <XCircle size={44} className="mx-auto text-ember" />
            <h1 className="mt-5 text-xl font-bold text-white">Couldn't confirm the change</h1>
            <p className="mt-2 text-sm text-slate-400">{message}</p>
            <Link to="/settings" className="mt-6 inline-block rounded-xl bg-white px-5 py-2.5 font-semibold text-ink-950 hover:bg-trace">
              Go to settings
            </Link>
          </>
        )}
      </div>
    </AuthCard>
  );
}