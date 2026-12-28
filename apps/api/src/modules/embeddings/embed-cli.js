import { pool, query } from "../../db/pool.js";
import { embedRepository } from "./embed-repo.js";
import { searchVector } from "./vector-search.js";

async function main() {
  const q = process.argv.slice(2).join(" ").trim();
  if (!q) throw new Error('Usage: npm run embed:cli -w apps/api -- "describe what you are looking for"');

  const [repo] = await query(
    `SELECT id, name, chunk_count FROM repositories WHERE status = 'ready' AND chunk_count > 0 ORDER BY updated_at DESC LIMIT 1`,
  );
  if (!repo) throw new Error("No analyzed repository found. Import one and wait for it to reach Ready.");
  console.log(`Repository: ${repo.name} (${repo.chunk_count} chunks)`);

  const t0 = performance.now();
  const e = await embedRepository({
    repositoryId: repo.id,
    onProgress: (done, total) => process.stdout.write(`\r  embedding ${done}/${total}`),
  });
  console.log(`\nModel: ${e.model}`);
  console.log(`Embedded ${e.embedded} new, reused ${e.reused}, ${e.total} total (${Math.round(performance.now() - t0)} ms)\n`);

  console.log(`Query: "${q}"`);
  const t1 = performance.now();
  const r = await searchVector({ repositoryId: repo.id, q, limit: 10 });
  console.log(`${r.results.length} result(s) in ${Math.round(performance.now() - t1)} ms\n`);
  for (const x of r.results) {
    console.log(`${x.score.toFixed(3)}  ${x.kind.padEnd(9)} ${x.title.slice(0, 40).padEnd(40)} ${x.reference}`);
    for (const m of x.matches.slice(0, 2)) console.log(`          ${String(m.line).padStart(5)} │ ${m.text}`);
  }
}

main()
  .catch((err) => { console.error(err.message); process.exitCode = 1; })
  .finally(() => pool.end());