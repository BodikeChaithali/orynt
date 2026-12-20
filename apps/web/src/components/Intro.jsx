import { motion } from "framer-motion";
import { useEffect } from "react";
import { OryntMark, Wordmark } from "./Logo";

const TAGLINE = "Never lose your way in a codebase.";

/** Full-screen brand reveal shown once per browser session. Click anywhere to skip. */
export default function Intro({ onDone }) {
  useEffect(() => {
    const t = setTimeout(onDone, 3400);
    return () => clearTimeout(t);
  }, [onDone]);

  return (
    <motion.div
      className="fixed inset-0 z-[100] grid cursor-pointer place-items-center overflow-hidden bg-ink-950"
      exit={{ opacity: 0, scale: 1.04 }}
      transition={{ duration: 0.7, ease: "easeInOut" }}
      onClick={onDone}
    >
      {/* concentric rings expand outward, like the brand artwork */}
      {[520, 820, 1140].map((d, i) => (
        <motion.div
          key={d}
          className="absolute rounded-full border border-electric/15"
          style={{ width: d, height: d, borderStyle: i === 1 ? "dashed" : "solid" }}
          initial={{ opacity: 0, scale: 0.4 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 1.4, delay: 0.1 + i * 0.18, ease: "easeOut" }}
        />
      ))}
      <div className="absolute h-72 w-72 rounded-full bg-pulse/25 blur-[110px]" />

      <div className="relative z-10 flex flex-col items-center gap-6 px-6 sm:flex-row sm:gap-8">
        <motion.div
          initial={{ opacity: 0, scale: 0.5, rotate: -120 }}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          transition={{ duration: 1.1, ease: "easeOut" }}
        >
          <OryntMark size={170} />
        </motion.div>

        <div className="text-center sm:text-left">
          <h1 className="flex justify-center sm:justify-start">
            <motion.span
              initial={{ opacity: 0, y: 36, filter: "blur(12px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ delay: 0.6, duration: 0.8, ease: "easeOut" }}
            >
              <Wordmark size="clamp(3.5rem, 11vw, 6.5rem)" />
            </motion.span>
          </h1>

          <motion.p
            className="mt-5 text-[11px] tracking-[0.22em] text-violet-200/80 sm:text-sm"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.4, duration: 0.8 }}
          >
            {TAGLINE}
          </motion.p>

          <motion.div
            className="mx-auto mt-4 h-[3px] w-full max-w-xs rounded-full bg-gradient-to-r from-pulse via-electric to-trace sm:mx-0"
            style={{ transformOrigin: "left" }}
            initial={{ scaleX: 0 }} animate={{ scaleX: 1 }}
            transition={{ delay: 1.6, duration: 1, ease: "easeOut" }}
          />
        </div>
      </div>

      <p className="absolute bottom-8 text-xs text-slate-600">click to skip</p>
    </motion.div>
  );
}