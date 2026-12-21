import { LogOut } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import GraphBackground from "./GraphBackground";
import Logo from "./Logo";

export default function AppShell({ children }) {
  const { user, logout } = useAuth();
  const nav = useNavigate();

  return (
    <div className="relative min-h-screen">
      <GraphBackground className="z-0 opacity-50" />
      <header className="glass sticky top-0 z-20 border-x-0 border-t-0">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
          <Link to="/dashboard"><Logo /></Link>
          <div className="flex items-center gap-3">
            <Link to="/settings" title="Account settings" className="flex items-center gap-3 rounded-xl px-2 py-1 transition hover:bg-white/5">
              <span className="hidden text-sm text-slate-400 sm:block">{user?.name}</span>
              <div className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-br from-trace to-pulse text-sm font-bold text-ink-950">
                {user?.name?.[0]?.toUpperCase()}
              </div>
            </Link>
            <button
              onClick={async () => { await logout(); nav("/"); }}
              className="rounded-lg p-2 text-slate-400 transition hover:bg-white/5 hover:text-white"
              title="Sign out"
            >
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>
      <main className="relative z-10 mx-auto max-w-6xl px-6 py-10">{children}</main>
    </div>
  );
}