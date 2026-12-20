import { useEffect, useState } from "react";
import { api } from "../lib/api";

const LABELS = { api: "API", postgres: "Postgres", redis: "Redis", ai: "AI service" };

export default function SystemStatus() {
  const [health, setHealth] = useState(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api.get("/health").then((h) => alive && setHealth(h)).catch(() => alive && setHealth(null));
    load();
    const id = setInterval(load, 10000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {Object.keys(LABELS).map((k) => {
        const up = health?.checks[k] === "up";
        return (
          <span key={k} className="glass inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs text-slate-300">
            <span className={`h-2 w-2 rounded-full ${up ? "bg-lime shadow-[0_0_8px_#a3e635]" : "bg-ember"}`} />
            {LABELS[k]}
          </span>
        );
      })}
    </div>
  );
}