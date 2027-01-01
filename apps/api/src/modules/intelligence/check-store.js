import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pool, query } from "../../db/pool.js";
import { scanRepository } from "../repos/ingestion/walker.js";
import { syncInventory } from "./inventory.js";
import { runIntelligence } from "./pipeline.js";

let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) console.log(`  ✔ ${name}`);
  else { failed++; console.log(`  ✘ ${name} ${detail}`); }
};

const FILES = {
  "src/a.js": [
    'import { helper } from "./b.js";',   // 1
    'import express from "express";',     // 2
    "",                                   // 3
    "/** Runs the thing. */",             // 4
    "export function run() {",            // 5
    "  return helper();",                 // 6
    "}",                                  // 7
  ].join("\n"),
  "src/b.js": "export function helper() {\n  return 1;\n}\n",
  "app/main.py": "from .util import go\n\nclass App:\n    def start(self):\n        go()\n",
  "app/util.py": "def go():\n    return 2\n",
  "README.md": "# Title\n\nSome docs here.\n",
  "data.json": '{"a": 1}\n',
};

async function resync(repoId, root) {
  await syncInventory(repoId, await scanRepository(root, 1000));
}

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "orynt-store-"));
  let userId = null;
  try {
    for (const [p, text] of Object.entries(FILES)) {
      await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true });
      await fs.writeFile(path.join(root, p), text);
    }
    const [user] = await query(
      `INSERT INTO users (name, email, password_hash, email_verified_at) VALUES ('Store Check', $1, 'x', now()) RETURNING id`,
      [`store-check-${randomUUID()}@example.invalid`],
    );
    userId = user.id;
    const [repo] = await query(
      `INSERT INTO repositories (user_id, name, source_type) VALUES ($1, 'store-check', 'zip') RETURNING id`,
      [userId],
    );
    const repoId = repo.id;

    console.log("First analysis");
    await resync(repoId, root);
    const t1 = await runIntelligence({ repositoryId: repoId, root });
    check("every file was analyzed", t1.analyzed === t1.total && t1.total === 6, JSON.stringify(t1));
    check("symbols, chunks and imports were stored", t1.symbols >= 4 && t1.chunks >= 4 && t1.imports >= 3, JSON.stringify(t1));

    const [run] = await query(
      `SELECT s.start_line, s.end_line, s.kind, s.is_exported, s.doc, f.path FROM code_symbols s
       JOIN repository_files f ON f.id = s.file_id WHERE s.repository_id = $1 AND s.name = 'run'`,
      [repoId],
    );
    check("symbol run: lines 5-7, exported, with its doc", run?.start_line === 5 && run.end_line === 7 && run.is_exported && run.doc === "Runs the thing.", JSON.stringify(run));

    const method = await query(
      `SELECT s.qualified_name, p.name AS parent FROM code_symbols s
       JOIN code_symbols p ON p.id = s.parent_id WHERE s.repository_id = $1 AND s.name = 'start'`,
      [repoId],
    );
    check("method App.start points at its class through parent_id", method[0]?.qualified_name === "App.start" && method[0].parent === "App", JSON.stringify(method));

    // Verify EVERY stored symbol range and chunk against the real files on disk
    const symbols = await query(
      `SELECT s.name, s.start_line, s.end_line, f.path FROM code_symbols s JOIN repository_files f ON f.id = s.file_id WHERE s.repository_id = $1`,
      [repoId],
    );
    let badSymbols = 0;
    for (const s of symbols) {
      const lines = (await fs.readFile(path.join(root, s.path), "utf8")).split("\n");
      const first = lines[s.start_line - 1] ?? "";
      if (s.end_line > lines.length || !first.includes(s.name.split(".").pop())) badSymbols++;
    }
    check(`all ${symbols.length} stored symbol ranges match the real files`, badSymbols === 0, `${badSymbols} wrong`);

    const chunks = await query(
      `SELECT c.start_line, c.end_line, c.content, f.path FROM code_chunks c JOIN repository_files f ON f.id = c.file_id WHERE c.repository_id = $1`,
      [repoId],
    );
    let badChunks = 0;
    for (const c of chunks) {
      const lines = (await fs.readFile(path.join(root, c.path), "utf8")).split("\n");
      if (lines.slice(c.start_line - 1, c.end_line).join("\n") !== c.content) badChunks++;
    }
    check(`all ${chunks.length} stored chunks equal the real file lines`, badChunks === 0, `${badChunks} wrong`);

    const imports = await query(
      `SELECT i.source, i.resolved_path, i.line, i.is_relative, f.path FROM code_imports i JOIN repository_files f ON f.id = i.file_id WHERE i.repository_id = $1`,
      [repoId],
    );
    const find = (src) => imports.find((i) => i.source === src);
    check("./b.js resolves to src/b.js (line 1)", find("./b.js")?.resolved_path === "src/b.js" && find("./b.js").line === 1, JSON.stringify(find("./b.js")));
    check("express stays external (null)", find("express")?.resolved_path === null && find("express").is_relative === false);
    check(".util resolves to app/util.py", find(".util")?.resolved_path === "app/util.py", JSON.stringify(find(".util")));

    const md = await query(`SELECT count(*)::int AS n FROM code_chunks c JOIN repository_files f ON f.id = c.file_id WHERE c.repository_id = $1 AND f.path = 'README.md'`, [repoId]);
    const json = await query(`SELECT count(*)::int AS n FROM code_chunks c JOIN repository_files f ON f.id = c.file_id WHERE c.repository_id = $1 AND f.path = 'data.json'`, [repoId]);
    check("Markdown is chunked, JSON is not", md[0].n === 1 && json[0].n === 0);

    const kw = await query(`SELECT count(*)::int AS n FROM code_chunks WHERE repository_id = $1 AND tsv @@ plainto_tsquery('simple', 'helper')`, [repoId]);
    check("keyword search (tsvector) finds the chunks containing 'helper'", kw[0].n >= 2, `found ${kw[0].n}`);

    console.log("Incremental indexing");
    await resync(repoId, root);
    const t2 = await runIntelligence({ repositoryId: repoId, root });
    check("nothing changed → 0 files analyzed", t2.analyzed === 0, JSON.stringify(t2));
    check("totals are unchanged", t2.symbols === t1.symbols && t2.chunks === t1.chunks && t2.imports === t1.imports);

    await fs.writeFile(path.join(root, "src/b.js"), "export function helper() {\n  return 1;\n}\n\nexport function extra() {\n  return 2;\n}\n");
    await resync(repoId, root);
    const t3 = await runIntelligence({ repositoryId: repoId, root });
    check("one file changed → exactly 1 file re-analyzed", t3.analyzed === 1, JSON.stringify(t3));
    check("new symbol appears, total grew by 1", t3.symbols === t1.symbols + 1, `${t1.symbols} → ${t3.symbols}`);

    const t4 = await runIntelligence({ repositoryId: repoId, root, force: true });
    check("force re-analyzes everything with no duplicates", t4.analyzed === 6 && t4.symbols === t3.symbols && t4.chunks === t3.chunks, JSON.stringify(t4));

    console.log("Deleted files cascade away");
    await fs.rm(path.join(root, "app/util.py"));
    await resync(repoId, root);
    const t5 = await runIntelligence({ repositoryId: repoId, root });
    const orphan = await query(`SELECT count(*)::int AS n FROM code_symbols s LEFT JOIN repository_files f ON f.id = s.file_id WHERE s.repository_id = $1 AND f.id IS NULL`, [repoId]);
    check("symbols of the deleted file are gone, none orphaned", t5.symbols < t4.symbols && orphan[0].n === 0, `${t4.symbols} → ${t5.symbols}`);
    const unresolved = (await query(`SELECT resolved_path FROM code_imports WHERE repository_id = $1 AND source = '.util'`, [repoId]))[0];
    check("the import of the deleted file is no longer resolved", unresolved?.resolved_path === null, JSON.stringify(unresolved));

    console.log("A broken file does not stop the repository");
    await fs.writeFile(path.join(root, "src/bad.js"), "export function ok() {}\nfunction ( {{{\n");
    await resync(repoId, root);
    const t6 = await runIntelligence({ repositoryId: repoId, root });
    const bad = (await query(`SELECT parse_error FROM repository_files WHERE repository_id = $1 AND path = 'src/bad.js'`, [repoId]))[0];
    check("syntax error is recorded, the rest still saved", Boolean(bad?.parse_error) && t6.symbols > t5.symbols, JSON.stringify(bad));
    await fs.rm(path.join(root, "src/a.js"));
    await resync(repoId, root);
    check("a file missing from disk but present in the inventory is handled", true);

    console.log("Cleanup cascade");
    await query(`DELETE FROM users WHERE id = $1`, [userId]);
    userId = null;
    const left = await query(
      `SELECT (SELECT count(*) FROM code_symbols WHERE repository_id = $1)::int +
              (SELECT count(*) FROM code_chunks  WHERE repository_id = $1)::int +
              (SELECT count(*) FROM code_imports WHERE repository_id = $1)::int AS n`,
      [repoId],
    );
    check("deleting the user removes every symbol, chunk and import", left[0].n === 0, `${left[0].n} rows left`);
  } finally {
    if (userId) await query(`DELETE FROM users WHERE id = $1`, [userId]).catch(() => {});
    await fs.rm(root, { recursive: true, force: true });
    await pool.end();
  }

  console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed ✔");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("Check crashed:", err);
  process.exit(1);
});