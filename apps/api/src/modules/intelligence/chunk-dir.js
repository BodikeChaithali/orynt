import fs from "node:fs/promises";
import path from "node:path";
import { reposDir } from "../../config/storage.js";
import { scanRepository } from "../repos/ingestion/walker.js";
import { analyzeFile } from "./analyze.js";
import { LIMITS } from "./chunker.js";
import { cleanSource, splitLines } from "./parse.js";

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
  console.log(`Chunking: ${root}\n`);

  const files = await scanRepository(root, 20000);
  const started = performance.now();
  const kinds = {};
  const sizes = [];
  const samples = [];
  const problems = [];
  let chunkTotal = 0, filesWithChunks = 0, failed = 0;

  for (const f of files) {
    const source = await fs.readFile(path.join(root, f.path), "utf8");
    const r = await analyzeFile({ path: f.path, language: f.language, source });
    if (r.status === "failed") failed++;
    if (r.chunks.length) filesWithChunks++;

    const lines = splitLines(cleanSource(source));
    for (const c of r.chunks) {
      chunkTotal++;
      kinds[c.kind] = (kinds[c.kind] ?? 0) + 1;
      sizes.push(c.charCount);
      const slice = lines.slice(c.startLine - 1, c.endLine).join("\n");
      if (c.startLine < 1 || c.endLine > lines.length || !slice.startsWith(c.content.slice(0, 200))) problems.push(`${f.path}:${c.startLine}-${c.endLine} content does not match the file`);
      if (c.charCount > LIMITS.maxChars && c.startLine !== c.endLine) problems.push(`${f.path}:${c.startLine}-${c.endLine} is ${c.charCount} chars (limit ${LIMITS.maxChars})`);
      if (samples.length < 12 && c.kind !== "module") samples.push(`${c.kind.padEnd(9)} ${c.title.slice(0, 36).padEnd(36)} ${f.path}:${c.startLine}-${c.endLine} (${c.charCount} chars)`);
    }
    // every non-blank line must be inside some chunk (for files that are chunked at all)
    if (r.chunks.length) {
      const miss = lines.findIndex((t, i) => t.trim() && !r.chunks.some((c) => c.startLine <= i + 1 && c.endLine >= i + 1));
      if (miss >= 0) problems.push(`${f.path}:${miss + 1} is not covered by any chunk`);
    }
  }
  const seconds = (performance.now() - started) / 1000;

  sizes.sort((a, b) => a - b);
  const pct = (p) => sizes[Math.min(sizes.length - 1, Math.floor(sizes.length * p))] ?? 0;
  console.log("Chunks by kind:"); console.table(kinds);
  console.log(`${files.length} files (${filesWithChunks} chunked) → ${chunkTotal} chunks in ${seconds.toFixed(2)}s`);
  console.log(`chunk size (chars): median ${pct(0.5)} · p90 ${pct(0.9)} · max ${sizes.at(-1) ?? 0} (limit ${LIMITS.maxChars})`);
  console.log(`${failed} file(s) fell back after a parser failure · ${problems.length} problem(s)`);
  console.log("\nSample chunks (open one to check the lines):");
  for (const s of samples) console.log("  " + s);
  if (problems.length) { console.log("\nPROBLEMS:"); problems.slice(0, 15).forEach((p) => console.log("  " + p)); }
  process.exit(problems.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});