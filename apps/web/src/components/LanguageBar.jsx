import { motion } from "framer-motion";
import { langColor } from "../lib/format";

export default function LanguageBar({ stats, showLegend = false }) {
  const entries = Object.entries(stats).sort((a, b) => b[1].lines - a[1].lines);
  const total = entries.reduce((s, [, v]) => s + v.lines, 0) || 1;
  const shown = showLegend ? entries : entries.slice(0, 4);

  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-white/5">
        {entries.map(([lang, v], i) => (
          <motion.div
            key={lang}
            style={{ background: langColor(lang) }}
            initial={{ width: 0 }}
            animate={{ width: `${(v.lines / total) * 100}%` }}
            transition={{ duration: 0.9, delay: i * 0.05, ease: "easeOut" }}
            title={`${lang}: ${v.lines.toLocaleString()} lines`}
          />
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
        {shown.map(([lang, v]) => (
          <span key={lang} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: langColor(lang) }} />
            {lang} <span className="text-slate-500">{Math.round((v.lines / total) * 100)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}