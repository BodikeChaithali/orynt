import { pool, query } from "../../db/pool.js";
import { searchFullText } from "./fulltext.js";

async function main() {
  const q = process.argv.slice(2).join(" ").trim();
  if (!q) throw new Error('Usage: npm run search:cli -w apps/api -- "your search"');

  const [repo] = await query(
    `SELECT id, name, chunk_count FROM repositories WHERE status = 'ready' AND chunk_count > 0 ORDER BY updated_at DESC LIMIT 1`,
  );
  if (!repo) throw new Error("No analyzed repository found. Import one and wait for it to reach Ready.");
  console.log(`Repository: ${repo.name} (${repo.chunk_count} chunks)\nQuery: "${q}"\n`);

  const t0 = performance.now();
  const r = await searchFullText({ repositoryId: repo.id, q, limit: 10 });
  const ms = Math.round(performance.now() - t0);

  console.log(`terms: ${r.terms.join(", ")} · mode: ${r.mode} · ${r.total} result(s) in ${ms} ms\n`);
  for (const x of r.results) {
    console.log(`${x.rank.toFixed(3)}  ${x.kind.padEnd(9)} ${x.title.slice(0, 40).padEnd(40)} ${x.reference}`);
    for (const m of x.matches) console.log(`          ${String(m.line).padStart(5)} │ ${m.text}`);
  }
}

main()
  .catch((err) => { console.error(err.message); process.exitCode = 1; })
  .finally(() => pool.end());