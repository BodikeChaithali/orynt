import fs from "node:fs/promises";
import path from "node:path";
import { reposDir } from "../../config/storage.js";
import { scanRepository } from "../repos/ingestion/walker.js";
import { grammarFor } from "./languages.js";
import { parseFile } from "./parse.js";

/** Uses the folder you pass in, or the most recently imported repository. */
async function pickRoot() {
  const arg = process.argv[2];
  if (arg) return path.resolve(arg);
  const entries = await fs.readdir(reposDir, { withFileTypes: true });
  const dirs = await Promise.all(
    entries.filter((e) => e.isDirectory()).map(async (e) => ({ dir: path.join(reposDir, e.name), t: (await fs.stat(path.join(reposDir, e.name))).mtimeMs })),
  );
  if (!dirs.length) throw new Error(`No repositories found in ${reposDir}. Import one first, or pass a folder path.`);
  return dirs.sort((a, b) => b.t - a.t)[0].dir;
}

async function main() {
  const root = await pickRoot();
  console.log(`Parsing: ${root}\n`);

  const files = (await scanRepository(root, 20000)).filter((f) => grammarFor(f.path));
  if (!files.length) {
    console.log("No JavaScript, TypeScript or Python files in this folder.");
    return;
  }

  const started = performance.now();
  const results = [];
  for (const f of files) {
    const source = await fs.readFile(path.join(root, f.path), "utf8");
    results.push(await parseFile({ path: f.path, source }));
  }
  const total = performance.now() - started;

  const by = {};
  for (const r of results) {
    const g = (by[r.grammar] ??= { files: 0, ok: 0, errors: 0, failed: 0, ms: 0, max: 0 });
    g.files++;
    g[r.status === "ok" ? "ok" : r.status === "errors" ? "errors" : "failed"]++;
    g.ms += r.ms;
    g.max = Math.max(g.max, r.ms);
  }
  console.table(
    Object.fromEntries(
      Object.entries(by).map(([g, s]) => [g, { files: s.files, clean: s.ok, "syntax errors": s.errors, failed: s.failed, "avg ms": +(s.ms / s.files).toFixed(1), "max ms": +s.max.toFixed(1) }]),
    ),
  );
  console.log(`\n${files.length} files in ${(total / 1000).toFixed(2)}s (${Math.round(files.length / (total / 1000))} files/s)`);

  const withErrors = results.filter((r) => r.status === "errors");
  if (withErrors.length) {
    console.log(`\nFiles with syntax errors (${withErrors.length}) — first 10:`);
    for (const r of withErrors.slice(0, 10)) console.log(`  ${r.path}:${r.errors[0]?.line ?? "?"}  ${r.errors[0]?.message ?? ""}`);
  }
  const failed = results.filter((r) => r.status === "failed");
  if (failed.length) {
    console.log(`\nFAILED to parse (${failed.length}):`);
    for (const r of failed.slice(0, 10)) console.log(`  ${r.path}  ${r.error}`);
  }

  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});