import { motion } from "framer-motion";
import { KeyRound, Loader2, LogOut, Mail, ShieldAlert, User } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import AppShell from "../components/AppShell";
import ConfirmDialog from "../components/ConfirmDialog";
import SpotlightCard from "../components/SpotlightCard";
import { useAuth } from "../context/AuthContext";
import { api, ApiError } from "../lib/api";

function errText(err) {
  if (err instanceof ApiError) {
    const detail = err.details ? Object.values(err.details).flat().join(" · ") : "";
    return detail || err.message;
  }
  return "Something went wrong. Please try again.";
}

function Section({ icon: Icon, title, desc, danger = false, children }) {
  return (
    <SpotlightCard className={`p-6 ${danger ? "ring-1 ring-ember/30" : ""}`}>
      <div className="mb-5 flex items-start gap-3.5">
        <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${danger ? "bg-ember/10 text-ember" : "bg-white/5 text-trace"}`}>
          <Icon size={20} />
        </div>
        <div>
          <h2 className="font-semibold text-white">{title}</h2>
          <p className="mt-0.5 text-sm text-slate-400">{desc}</p>
        </div>
      </div>
      {children}
    </SpotlightCard>
  );
}

function Msg({ msg }) {
  if (!msg) return null;
  return (
    <p className={`mt-4 rounded-lg border p-3 text-sm ${msg.ok ? "border-lime/20 bg-lime/5 text-lime" : "border-ember/20 bg-ember/5 text-ember"}`}>
      {msg.text}
    </p>
  );
}

function Button({ busy, danger = false, children, ...rest }) {
  return (
    <button
      disabled={busy}
      {...rest}
      className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition hover:brightness-110 disabled:opacity-60 ${
        danger ? "bg-ember text-ink-950" : "bg-gradient-to-r from-pulse via-electric to-trace text-white"
      }`}
    >
      {busy && <Loader2 size={16} className="animate-spin" />}
      {children}
    </button>
  );
}

/* ───────── profile ───────── */
function ProfileSection({ user, refresh }) {
  const [name, setName] = useState(user.name);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api.patch("/account", { name });
      await refresh();
      setMsg({ ok: true, text: "Name updated." });
    } catch (err) {
      setMsg({ ok: false, text: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section icon={User} title="Profile" desc="How your name appears in Orynt.">
      <form onSubmit={submit} className="space-y-3">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" required />
        <Button busy={busy} disabled={busy || name.trim() === user.name}>Save name</Button>
      </form>
      <Msg msg={msg} />
    </Section>
  );
}

/* ───────── email ───────── */
function EmailSection({ user, pendingEmail, onRequested }) {
  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.post("/account/email", { newEmail, password });
      setMsg({ ok: true, text: `We sent a confirmation link to ${r.pendingEmail}. Your email changes once you click it.` });
      setNewEmail("");
      setPassword("");
      onRequested();
    } catch (err) {
      setMsg({ ok: false, text: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section icon={Mail} title="Email address" desc={`You sign in with ${user.email}.`}>
      {pendingEmail && !msg && (
        <p className="mb-4 rounded-lg border border-trace/20 bg-trace/5 p-3 text-sm text-trace">
          Waiting for you to confirm <b>{pendingEmail}</b>. Check that inbox for the link.
        </p>
      )}
      <form onSubmit={submit} className="space-y-3">
        <input className="input" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="New email address" required />
        <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Current password" required />
        <Button busy={busy}>Send confirmation link</Button>
      </form>
      <Msg msg={msg} />
    </Section>
  );
}

/* ───────── password ───────── */
function PasswordSection() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    if (next !== confirm) return setMsg({ ok: false, text: "The two new passwords don't match." });
    setBusy(true);
    setMsg(null);
    try {
      await api.post("/account/password", { currentPassword: current, newPassword: next });
      setCurrent(""); setNext(""); setConfirm("");
      setMsg({ ok: true, text: "Password updated. Your other devices were signed out." });
    } catch (err) {
      setMsg({ ok: false, text: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section icon={KeyRound} title="Password" desc="Changing it signs out every other device.">
      <form onSubmit={submit} className="space-y-3">
        <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Current password" required />
        <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="New password (min 8 characters)" required />
        <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Confirm new password" required />
        <Button busy={busy}>Update password</Button>
      </form>
      <Msg msg={msg} />
    </Section>
  );
}

/* ───────── sessions ───────── */
function SessionsSection() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const run = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api.post("/account/logout-all");
      setMsg({ ok: true, text: "Every other device has been signed out. You stay signed in here." });
    } catch (err) {
      setMsg({ ok: false, text: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section icon={LogOut} title="Sessions" desc="Lost a device or used a shared computer? Sign out everywhere else.">
      <Button busy={busy} onClick={run} type="button">Sign out of all other devices</Button>
      <Msg msg={msg} />
    </Section>
  );
}

/* ───────── delete account ───────── */
function DangerSection({ repoCount }) {
  const { clearUser } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setPassword("");
    setError(null);
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post("/account/delete", { password });
      nav("/", { replace: true });
      clearUser();
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  };

  return (
    <Section
      danger
      icon={ShieldAlert}
      title="Delete account"
      desc="Permanently removes your account, your repositories and all indexed data. This can't be undone."
    >
      <button
        onClick={() => setOpen(true)}
        className="rounded-xl border border-ember/40 px-5 py-2.5 text-sm font-semibold text-ember transition hover:bg-ember/10"
      >
        Delete my account
      </button>

      <ConfirmDialog
        open={open}
        danger
        busy={busy}
        error={error}
        title="Delete your account?"
        message={`This permanently deletes your account${repoCount ? ` and ${repoCount} ${repoCount === 1 ? "repository" : "repositories"}` : ""}. Enter your password to confirm.`}
        confirmLabel={busy ? "Deleting…" : "Delete forever"}
        onConfirm={confirm}
        onCancel={close}
      >
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          placeholder="Your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && password && confirm()}
          autoFocus
        />
      </ConfirmDialog>
    </Section>
  );
}

/* ───────── page ───────── */
export default function Settings() {
  const { user, refresh } = useAuth();
  const [account, setAccount] = useState(null);

  const loadAccount = useCallback(() => api.get("/account").then((r) => setAccount(r.user)).catch(() => {}), []);
  useEffect(() => { loadAccount(); }, [loadAccount]);

  return (
    <AppShell>
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-2xl space-y-6">
        <div className="mb-2">
          <p className="mb-1 font-mono text-sm text-trace">~/settings</p>
          <h1 className="text-3xl font-bold text-white">Account settings</h1>
          {account && (
            <p className="mt-2 text-sm text-slate-500">
              Member since {new Date(account.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}
              {" · "}{account.repoCount} {account.repoCount === 1 ? "repository" : "repositories"}
            </p>
          )}
        </div>

        <ProfileSection user={user} refresh={refresh} />
        <EmailSection user={user} pendingEmail={account?.pendingEmail} onRequested={loadAccount} />
        <PasswordSection />
        <SessionsSection />
        <DangerSection repoCount={account?.repoCount ?? 0} />
      </motion.div>
    </AppShell>
  );
}