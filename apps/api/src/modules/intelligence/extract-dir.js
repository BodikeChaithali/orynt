import fs from "node:fs/promises";
import path from "node:path";
import { reposDir } from "../../config/storage.js";
import { scanRepository } from "../repos/ingestion/walker.js";
import { extractFile } from "./extract.js";
import { grammarFor } from "./languages.js";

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
  console.log(`Extracting from: ${root}\n`);

  const files = (await scanRepository(root, 20000)).filter((f) => grammarFor(f.path));
  if (!files.length) return console.log("No JavaScript, TypeScript or Python files in this folder.");

  const started = performance.now();
  const kinds = {};
  const importKinds = {};
  const samples = [];
  let symbols = 0, imports = 0, badRange = 0, failedFiles = 0, errorFiles = 0, relative = 0, external = 0;

  for (const f of files) {
    const source = await fs.readFile(path.join(root, f.path), "utf8");
    const r = await extractFile({ path: f.path, source });
    if (r.status === "failed") { failedFiles++; console.log(`  FAILED ${f.path}: ${r.error}`); continue; }
    if (r.status === "errors") errorFiles++;

    const lines = source.replace(/^\uFEFF/, "").split("\n");
    for (const s of r.symbols) {
      symbols++;
      kinds[s.kind] = (kinds[s.kind] ?? 0) + 1;
      // verification: the range is inside the file, and the first line is real (non-blank) code
      const ok = s.startLine >= 1 && s.endLine <= lines.length && s.startLine <= s.endLine && lines[s.startLine - 1].trim() !== "";
      if (!ok) { badRange++; console.log(`  BAD RANGE ${f.path}:${s.startLine}-${s.endLine} ${s.qualifiedName}`); }
      if (samples.length < 15 && s.kind !== "variable") samples.push(`${s.kind.padEnd(9)} ${s.qualifiedName.padEnd(34)} ${f.path}:${s.startLine}-${s.endLine}`);
    }
    for (const i of r.imports) {
      imports++;
      importKinds[i.kind] = (importKinds[i.kind] ?? 0) + 1;
      i.source.startsWith(".") ? relative++ : external++;
    }
  }
  const seconds = (performance.now() - started) / 1000;

  console.log("Symbols by kind:"); console.table(kinds);
  console.log("Imports by kind:"); console.table(importKinds);
  console.log(`${files.length} files · ${symbols} symbols · ${imports} imports (${relative} relative, ${external} external) · ${seconds.toFixed(2)}s`);
  console.log(`${errorFiles} file(s) with syntax errors · ${failedFiles} failed · ${badRange} bad line ranges`);
  console.log("\nSample symbols (open one to check the lines):");
  for (const s of samples) console.log("  " + s);
  process.exit(failedFiles || badRange ? 1 : 0);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});