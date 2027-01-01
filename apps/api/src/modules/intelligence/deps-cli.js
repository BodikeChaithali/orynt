import { pool, query } from "../../db/pool.js";

async function main() {
  const symbolArg = process.argv.slice(2).join(" ").trim();
  const [repo] = await query(
    `SELECT id, name FROM repositories WHERE status = 'ready' AND symbol_count > 0 ORDER BY updated_at DESC LIMIT 1`,
  );
  if (!repo) throw new Error("No analyzed repository found. Import one and wait for it to reach Ready.");
  const id = repo.id;
  console.log(`Repository: ${repo.name}\n`);

  if (symbolArg) {
    const symbols = await query(
      `SELECT s.id, s.qualified_name, s.kind, s.start_line, f.path FROM code_symbols s
       JOIN repository_files f ON f.id = s.file_id
       WHERE s.repository_id = $1 AND (s.qualified_name = $2 OR s.name = $2) ORDER BY f.path LIMIT 5`,
      [id, symbolArg],
    );
    if (!symbols.length) throw new Error(`No symbol named "${symbolArg}"`);
    for (const s of symbols) {
      console.log(`${s.kind} ${s.qualified_name}  ${s.path}:${s.start_line}`);
      const out = await query(
        `SELECT r.kind, r.name, r.qualifier, r.line, r.ref_count, r.resolved, t.qualified_name AS target, tf.path AS target_path
         FROM code_relations r
         LEFT JOIN code_symbols t ON t.id = r.to_symbol_id
         LEFT JOIN repository_files tf ON tf.id = r.to_file_id
         WHERE r.from_symbol_id = $1 ORDER BY r.line`,
        [s.id],
      );
      console.log(`  uses (${out.length}):`);
      for (const r of out) {
        const written = `${r.qualifier ? r.qualifier + "." : ""}${r.name}`;
        console.log(`    line ${String(r.line).padStart(4)}  ${r.kind.padEnd(10)} ${written.padEnd(28)} → ${r.resolved ? `${r.target}  (${r.target_path})` : r.target_path ? `file ${r.target_path} (symbol unknown)` : "unresolved (external or dynamic)"}${r.ref_count > 1 ? `  ×${r.ref_count}` : ""}`);
      }
      const inc = await query(
        `SELECT r.kind, r.line, r.ref_count, c.qualified_name AS caller, f.path
         FROM code_relations r JOIN repository_files f ON f.id = r.file_id
         LEFT JOIN code_symbols c ON c.id = r.from_symbol_id
         WHERE r.to_symbol_id = $1 ORDER BY f.path, r.line`,
        [s.id],
      );
      console.log(`  used by (${inc.length}):`);
      for (const r of inc) console.log(`    ${r.path}:${r.line}  ${r.kind.padEnd(10)} from ${r.caller ?? "module-level code"}${r.ref_count > 1 ? `  ×${r.ref_count}` : ""}`);
      console.log();
    }
    return;
  }

  const [t] = await query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE resolved)::int AS resolved,
            count(*) FILTER (WHERE kind = 'calls')::int AS calls,
            count(*) FILTER (WHERE kind = 'extends')::int AS extends,
            count(*) FILTER (WHERE kind = 'implements')::int AS implements
     FROM code_relations WHERE repository_id = $1`,
    [id],
  );
  const [d] = await query(`SELECT count(*)::int AS edges FROM file_dependencies WHERE repository_id = $1`, [id]);
  console.log(`relations: ${t.total} (${t.calls} calls, ${t.extends} extends, ${t.implements} implements), ${t.resolved} resolved to a symbol`);
  console.log(`file dependency edges: ${d.edges}\n`);

  console.log("Most depended-on files (how many files depend on them):");
  for (const r of await query(
    `SELECT f.path, count(*)::int AS n FROM file_dependencies d JOIN repository_files f ON f.id = d.to_file_id
     WHERE d.repository_id = $1 GROUP BY f.path ORDER BY n DESC, f.path LIMIT 8`,
    [id],
  )) console.log(`  ${String(r.n).padStart(3)}  ${r.path}`);

  console.log("\nFiles that depend on the most others:");
  for (const r of await query(
    `SELECT f.path, count(*)::int AS n FROM file_dependencies d JOIN repository_files f ON f.id = d.from_file_id
     WHERE d.repository_id = $1 GROUP BY f.path ORDER BY n DESC, f.path LIMIT 8`,
    [id],
  )) console.log(`  ${String(r.n).padStart(3)}  ${r.path}`);

  console.log("\nMost used symbols:");
  for (const r of await query(
    `SELECT s.qualified_name, f.path, s.start_line, sum(r.ref_count)::int AS uses, count(DISTINCT r.file_id)::int AS files
     FROM code_relations r JOIN code_symbols s ON s.id = r.to_symbol_id JOIN repository_files f ON f.id = s.file_id
     WHERE r.repository_id = $1 GROUP BY s.id, f.path ORDER BY uses DESC, s.qualified_name LIMIT 8`,
    [id],
  )) console.log(`  ${String(r.uses).padStart(4)} uses in ${String(r.files).padStart(2)} file(s)  ${r.qualified_name}  (${r.path}:${r.start_line})`);

  console.log('\nTip: run with a symbol name to see what it uses and what uses it:\n  npm run deps:cli -w apps/api -- "handleLogin"');
}

main()
  .catch((err) => { console.error(err.message); process.exitCode = 1; })
  .finally(() => pool.end());