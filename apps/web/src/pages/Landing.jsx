import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Bug, Cpu, GitBranch, History, MessageSquare, Network } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import GraphBackground from "../components/GraphBackground";
import Intro from "../components/Intro";
import Logo, { OryntMark } from "../components/Logo";
import SpotlightCard from "../components/SpotlightCard";
import { useAuth } from "../context/AuthContext";

/* ───────────── data ───────────── */

const MODULES = [
  { icon: GitBranch, title: "Repository Management", desc: "Import from GitHub or ZIP. Every repo is indexed and versioned.", live: true, tint: "text-trace" },
  { icon: Cpu, title: "Code Intelligence Engine", desc: "Tree-sitter ASTs, symbol extraction and semantic code chunks.", live: false, tint: "text-pulse" },
  { icon: MessageSquare, title: "AI Codebase Assistant", desc: "Ask anything. Hybrid RAG answers with file and line citations.", live: false, tint: "text-electric" },
  { icon: Bug, title: "AI Debugging Engine", desc: "Paste a stack trace, get root cause analysis and a suggested patch.", live: false, tint: "text-trace" },
  { icon: Network, title: "Dependency & Impact Explorer", desc: "Interactive graphs that show what breaks if you change this.", live: false, tint: "text-pulse" },
  { icon: History, title: "Git Intelligence", desc: "Commit history, diffs and change summaries that explain why.", live: false, tint: "text-electric" },
];

const STEPS = [
  { n: "01", t: "Import", d: "Connect a GitHub repo or drop a ZIP. Orynt clones, scans and fingerprints every file." },
  { n: "02", t: "Understand", d: "Tree-sitter turns code into symbols, chunks and a living dependency graph." },
  { n: "03", t: "Ask & trace", d: "Get answers with file and line citations, plus the blast radius of any change." },
];

const LINES = [
  { t: "$ orynt ingest github.com/acme/payments", c: "text-slate-200" },
  { t: "✔ cloned @ 3f9a1c2", c: "text-lime" },
  { t: "✔ scanned 412 files · 8 languages", c: "text-lime" },
  { t: "? why does checkout() throw on an empty cart?", c: "text-pulse" },
  { t: "→ src/cart/service.ts:88    validateCart()", c: "text-trace" },
  { t: "→ src/checkout/handler.ts:41  calls validateCart()", c: "text-trace" },
  { t: "✔ answer backed by 3 verifiable sources", c: "text-lime" },
];

/* ───────────── typing terminal ───────────── */

function Terminal() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setCount((c) => (c >= LINES.length + 3 ? 0 : c + 1)), 950);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="glass overflow-hidden rounded-2xl shadow-2xl shadow-pulse/10">
      <div className="flex items-center gap-2 border-b border-white/5 px-4 py-3">
        <span className="h-3 w-3 rounded-full bg-ember/80" />
        <span className="h-3 w-3 rounded-full bg-yellow-400/80" />
        <span className="h-3 w-3 rounded-full bg-lime/80" />
        <span className="ml-3 font-mono text-xs text-slate-500">orynt — trace session</span>
      </div>
      <div className="min-h-[230px] space-y-1.5 p-5 font-mono text-[13px]">
        {LINES.slice(0, count).map((l) => (
          <motion.p key={l.t} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} className={l.c}>
            {l.t}
          </motion.p>
        ))}
        <span className="inline-block h-4 w-2 translate-y-0.5 animate-blink bg-trace" />
      </div>
    </div>
  );
}

/* ───────────── hero orbit: the six modules orbit the Orynt mark ───────────── */

function HeroOrbit() {
  const R = 180; // orbit radius in px
  return (
    <div className="-my-10 flex justify-center sm:my-0">
      <div className="relative grid h-[440px] w-[440px] shrink-0 scale-[0.72] place-items-center sm:scale-100">
        <div className="absolute inset-0 animate-orbit-slow rounded-full border border-dashed border-pulse/25" />
        <div className="absolute inset-[40px] rounded-full border border-white/10" />
        <div className="absolute inset-[110px] rounded-full border border-trace/15" />
        <div className="absolute h-64 w-64 rounded-full bg-pulse/25 blur-[90px]" />

        <div className="relative z-10"><OryntMark size={200} /></div>

        {/* rotating carrier: each chip counter-rotates so icons stay upright */}
        <div className="absolute inset-0 animate-orbit">
          {MODULES.map((m, i) => {
            const a = i * 60;
            return (
              <div
                key={m.title}
                className="absolute left-1/2 top-1/2 -ml-6 -mt-6 h-12 w-12"
                style={{ transform: `rotate(${a}deg) translateY(-${R}px) rotate(${-a}deg)` }}
              >
                <div className="animate-orbit-rev">
                  <div title={m.title} className={`glass grid h-12 w-12 place-items-center rounded-2xl shadow-lg shadow-black/40 ${m.tint}`}>
                    <m.icon size={22} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ───────────── page ───────────── */

export default function Landing() {
  const { user } = useAuth();

  // Splash shows once per session (and never for reduced-motion users)
  const [intro, setIntro] = useState(() => {
    try {
      return (
        !sessionStorage.getItem("orynt-intro") &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      );
    } catch {
      return false;
    }
  });
  const finishIntro = useCallback(() => {
    try { sessionStorage.setItem("orynt-intro", "1"); } catch { /* ignore */ }
    setIntro(false);
  }, []);

  return (
    <>
      <AnimatePresence>{intro && <Intro key="intro" onDone={finishIntro} />}</AnimatePresence>

      {/* the key remounts the page when the splash ends, so hero animations replay on reveal */}
      <div key={intro ? "pre" : "post"} className="relative min-h-screen overflow-x-hidden">
        <GraphBackground className="z-0 opacity-70" />
        <div className="pointer-events-none absolute -left-32 top-10 h-96 w-96 animate-float rounded-full bg-electric/20 blur-[120px]" />
        <div className="pointer-events-none absolute -right-32 top-60 h-96 w-96 animate-float rounded-full bg-pulse/25 blur-[120px] [animation-delay:-3s]" />

        {/* NAV */}
        <nav className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
          <Logo />
          <div className="flex items-center gap-2 sm:gap-4">
            <a href="#how" className="hidden px-2 py-2 text-sm text-slate-400 hover:text-white sm:block">How it works</a>
            <a href="#modules" className="hidden px-2 py-2 text-sm text-slate-400 hover:text-white sm:block">Modules</a>
            {user ? (
              <Link to="/dashboard" className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-ink-950 hover:bg-trace">Dashboard</Link>
            ) : (
              <>
                <Link to="/login" className="px-3 py-2 text-sm text-slate-300 hover:text-white">Sign in</Link>
                <Link to="/register" className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-ink-950 transition hover:bg-trace">Get started</Link>
              </>
            )}
          </div>
        </nav>

        {/* HERO */}
        <section className="relative z-10 mx-auto grid max-w-6xl items-center gap-10 px-6 pb-24 pt-10 lg:grid-cols-[1.05fr_1fr] lg:pt-16">
          <div>
            <motion.span
              initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
              className="glass inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs text-slate-300"
            >
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-lime" /> AI-powered codebase intelligence
            </motion.span>

            <motion.h1
              initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1, duration: 0.7 }}
              className="mt-6 text-5xl font-bold leading-[1.05] tracking-tight text-white sm:text-6xl"
            >
              Never lose your way in a <span className="text-gradient">codebase.</span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25, duration: 0.7 }}
              className="mt-6 max-w-lg text-lg text-slate-400"
            >
              Orynt navigates unfamiliar repositories for you. It maps every symbol and dependency, and every
              answer links back to the exact lines of code.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4, duration: 0.7 }}
              className="mt-9 flex flex-wrap gap-3"
            >
              <Link to={user ? "/dashboard" : "/register"} className="group inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-pulse via-electric to-trace px-6 py-3.5 font-semibold text-white transition hover:brightness-110">
                Start exploring <ArrowRight size={18} className="transition group-hover:translate-x-1" />
              </Link>
              <a href="#modules" className="glass rounded-xl px-6 py-3.5 font-medium text-slate-200 transition hover:bg-white/10">Explore modules</a>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.7 }}
              className="mt-10 flex flex-wrap gap-2 font-mono text-xs text-slate-500"
            >
              {["Tree-sitter", "pgvector", "Hybrid RAG", "Gemini"].map((t) => (
                <span key={t} className="rounded-md border border-white/5 bg-white/[0.03] px-2.5 py-1">{t}</span>
              ))}
            </motion.div>
          </div>

          <motion.div initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.3, duration: 1 }}>
            <HeroOrbit />
          </motion.div>
        </section>

        {/* HOW IT WORKS */}
        <section id="how" className="relative z-10 mx-auto max-w-6xl px-6 pb-28">
          <motion.h2 initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} className="mb-10 text-3xl font-bold text-white">
            From repo to answer, <span className="text-trace">with evidence.</span>
          </motion.h2>
          <div className="grid items-center gap-10 lg:grid-cols-2">
            <div className="space-y-4">
              {STEPS.map((s, i) => (
                <motion.div
                  key={s.n}
                  initial={{ opacity: 0, x: -24 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.12 }}
                  className="glass flex gap-5 rounded-2xl p-5"
                >
                  <span className="bg-gradient-to-br from-pulse to-trace bg-clip-text font-mono text-3xl font-bold text-transparent">{s.n}</span>
                  <div>
                    <h3 className="font-semibold text-white">{s.t}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-slate-400">{s.d}</p>
                  </div>
                </motion.div>
              ))}
            </div>
            <motion.div initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}>
              <Terminal />
            </motion.div>
          </div>
        </section>

        {/* MODULES */}
        <section id="modules" className="relative z-10 mx-auto max-w-6xl px-6 pb-28">
          <motion.h2 initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} className="mb-10 text-3xl font-bold text-white">
            Six modules. One <span className="text-pulse">source of truth.</span>
          </motion.h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {MODULES.map((f, i) => (
              <motion.div key={f.title} initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.08 }}>
                <SpotlightCard className="h-full p-6">
                  <div className="mb-4 flex items-center justify-between">
                    <div className={`grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-pulse/20 to-trace/20 ${f.tint}`}><f.icon size={22} /></div>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${f.live ? "bg-lime/10 text-lime" : "bg-white/5 text-slate-500"}`}>
                      {f.live ? "Live" : "Coming soon"}
                    </span>
                  </div>
                  <h3 className="mb-1.5 font-semibold text-white">{f.title}</h3>
                  <p className="text-sm leading-relaxed text-slate-400">{f.desc}</p>
                </SpotlightCard>
              </motion.div>
            ))}
          </div>
        </section>

        {/* FINAL CTA */}
        <section className="relative z-10 mx-auto max-w-3xl px-6 pb-28 text-center">
          <motion.div initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} className="glass rounded-3xl px-6 py-14">
            <div className="mx-auto mb-4 w-fit"><OryntMark size={110} /></div>
            <h2 className="text-3xl font-bold text-white">Ready to find your way?</h2>
            <p className="mx-auto mt-3 max-w-md text-slate-400">Import your first repository and let Orynt chart the territory.</p>
            <Link to={user ? "/dashboard" : "/register"} className="mt-7 inline-flex items-center gap-2 rounded-xl bg-white px-6 py-3 font-semibold text-ink-950 transition hover:bg-trace">
              {user ? "Open dashboard" : "Create free account"} <ArrowRight size={18} />
            </Link>
          </motion.div>
        </section>

        <footer className="relative z-10 border-t border-white/5 py-8 text-center text-sm text-slate-600">
          Orynt · Never lose your way in a codebase.
        </footer>
      </div>
    </>
  );
}