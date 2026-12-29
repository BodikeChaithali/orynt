import { pool, query } from "../../db/pool.js";
import { searchHybrid } from "./hybrid.js";

async function main() {
  const args = process.argv.slice(2);
  const modeArg = args.find((a) => a.startsWith("--mode="));
  const mode = modeArg ? modeArg.slice(7) : "hybrid";
  if (!["hybrid", "keyword", "semantic"].includes(mode)) throw new Error("--mode must be hybrid, keyword or semantic");
  const q = args.filter((a) => !a.startsWith("--")).join(" ").trim();
  if (!q) throw new Error('Usage: npm run hybrid:cli -w apps/api -- "your search" [--mode=hybrid|keyword|semantic]');

  const [repo] = await query(
    `SELECT id, name, chunk_count FROM repositories WHERE status = 'ready' AND chunk_count > 0 ORDER BY updated_at DESC LIMIT 1`,
  );
  if (!repo) throw new Error("No analyzed repository found. Import one and wait for it to reach Ready.");
  console.log(`Repository: ${repo.name} (${repo.chunk_count} chunks)\nQuery: "${q}"  mode: ${mode}\n`);

  const t0 = performance.now();
  const r = await searchHybrid({ repositoryId: repo.id, q, limit: 10, mode });
  const ms = Math.round(performance.now() - t0);

  console.log(`keyword: ${r.keyword.used ? `${r.keyword.total} match(es), ${r.keyword.mode} mode` : "not used"}`);
  console.log(`semantic: ${r.semantic.used ? `used (${r.semantic.model})` : `not used: ${r.semantic.reason}`}`);
  console.log(`${r.results.length} result(s) in ${ms} ms\n`);
  for (const x of r.results) {
    const tag = x.sources.map((s) => (s === "keyword" ? "K" : "S")).join("+").padEnd(3);
    const ranks = Object.entries(x.ranks).map(([k, v]) => `${k[0]}#${v}`).join(" ");
    console.log(`${x.score.toFixed(5)}  [${tag}] ${x.kind.padEnd(9)} ${x.title.slice(0, 34).padEnd(34)} ${x.reference}  (${ranks})`);
    for (const m of x.matches.slice(0, 2)) console.log(`            ${String(m.line).padStart(5)} │ ${m.text}`);
  }
  console.log("\n[K+S] = found by both searches. K#2 means rank 2 in the keyword list, S#1 rank 1 in the semantic list.");
}

main()
  .catch((err) => { console.error(err.message); process.exitCode = 1; })
  .finally(() => pool.end());