import { analyzeFile } from "./analyze.js";
import { LIMITS, lineChunks } from "./chunker.js";
import { cleanSource, splitLines } from "./parse.js";

let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) console.log(`  ✔ ${name}`);
  else { failed++; console.log(`  ✘ ${name} ${detail}`); }
};

const run = (path, source, language = "JavaScript") => analyzeFile({ path, language, source });

/** Every non-blank line of the file must belong to at least one chunk. */
function covered(source, chunks) {
  const lines = splitLines(cleanSource(source));
  const missing = [];
  lines.forEach((text, i) => {
    if (text.trim() && !chunks.some((c) => c.startLine <= i + 1 && c.endLine >= i + 1)) missing.push(i + 1);
  });
  return missing;
}
const ranges = (chunks, n) => chunks.every((c) => c.startLine >= 1 && c.endLine <= n && c.startLine <= c.endLine);
const withinLimits = (chunks) => chunks.every((c) => c.charCount <= LIMITS.maxChars && c.endLine - c.startLine + 1 <= LIMITS.maxLines);
const noOverlap = (chunks) => chunks.every((c, i) => i === 0 || c.startLine > chunks[i - 1].endLine);
const contentMatches = (source, chunks) => {
  const lines = splitLines(cleanSource(source));
  return chunks.every((c) => c.content === lines.slice(c.startLine - 1, c.endLine).join("\n"));
};

async function main() {
  console.log("Medium functions get their own exact chunks");
  const body = (tag) => Array.from({ length: 30 }, (_, i) => `  const ${tag}${i} = compute(${i}); // padding padding`);
  const src = [
    'import x from "x";',                  // 1
    "",                                    // 2
    "/** Doc for alpha. */",               // 3
    "export function alpha() {",           // 4
    ...body("a"),                          // 5-34
    "}",                                   // 35
    "",                                    // 36
    "export function beta() {",            // 37
    ...body("b"),                          // 38-67
    "}",                                   // 68
  ].join("\n");
  const r = await run("m.js", src);
  const alpha = r.chunks.find((c) => c.title === "alpha");
  const beta = r.chunks.find((c) => c.title === "beta");
  check("alpha chunk is lines 3-35 (includes its comment)", alpha?.startLine === 3 && alpha.endLine === 35, JSON.stringify(alpha && [alpha.startLine, alpha.endLine, alpha.title]));
  check("beta chunk is lines 37-68", beta?.startLine === 37 && beta.endLine === 68, JSON.stringify(beta && [beta.startLine, beta.endLine]));
  check("function chunks link to their symbol and have kind function", alpha?.kind === "function" && alpha.symbolId === r.symbols.find((s) => s.name === "alpha").id);
  const mod = r.chunks.find((c) => c.kind === "module");
  check("imports form a module-level chunk (line 1)", mod?.startLine === 1 && mod.endLine === 1 && mod.title === "module-level code", JSON.stringify(mod && [mod.startLine, mod.endLine, mod.title]));
  check("chunk_index is 0,1,2 in order", r.chunks.map((c) => c.chunkIndex).join() === "0,1,2", r.chunks.map((c) => c.chunkIndex).join());
  check("content equals the file's lines", contentMatches(src, r.chunks));
  check("every non-blank line is covered", covered(src, r.chunks).length === 0, covered(src, r.chunks).join());

  console.log("Small functions are merged, nothing is lost");
  const tiny = Array.from({ length: 40 }, (_, n) => `export function f${n}(a) { return a + ${n}; }`).join("\n");
  const t = await run("t.js", tiny);
  check("40 tiny functions become fewer than 10 chunks", t.chunks.length < 10 && t.chunks.length >= 1, `got ${t.chunks.length}`);
  check("merged chunks are titled as a group", t.chunks.every((c) => c.kind === "group"), t.chunks.map((c) => c.kind).join());
  check("all lines covered, no overlap, within limits", covered(tiny, t.chunks).length === 0 && noOverlap(t.chunks) && withinLimits(t.chunks));

  console.log("A large class is split into several chunks");
  const methods = Array.from({ length: 60 }, (_, n) => `  method${n}() {\n    const value = ${n} * 2;\n    return value + "some padding text to make this longer";\n  }`).join("\n");
  const bigSrc = `class Big {\n${methods}\n}\n`;
  const big = await run("big.js", bigSrc);
  check("more than 3 chunks", big.chunks.length > 3, `got ${big.chunks.length}`);
  check("within limits, no overlap, content matches", withinLimits(big.chunks) && noOverlap(big.chunks) && contentMatches(bigSrc, big.chunks));
  check("every method is inside some chunk", big.symbols.filter((s) => s.kind === "method").every((m) => big.chunks.some((c) => c.startLine <= m.startLine && c.endLine >= m.endLine)));
  check("every chunk title mentions Big", big.chunks.every((c) => c.title.includes("Big")), big.chunks.map((c) => c.title).join(" | "));
  check("all lines covered", covered(bigSrc, big.chunks).length === 0);

  console.log("A very long function is windowed");
  const longFn = `function huge() {\n${Array.from({ length: 400 }, (_, n) => `  x += ${n}; // padding line number ${n}`).join("\n")}\n}\n`;
  const huge = await run("huge.js", longFn);
  check("several parts, each titled (part i/n)", huge.chunks.length > 1 && huge.chunks.every((c, i) => c.title === `huge (part ${i + 1}/${huge.chunks.length})`), huge.chunks.map((c) => c.title).join(" | "));
  check("every part within limits", withinLimits(huge.chunks));
  check("parts overlap by at most the configured lines, and leave no gap", huge.chunks.every((c, i) => i === 0 || (c.startLine <= huge.chunks[i - 1].endLine + 1 && c.startLine > huge.chunks[i - 1].startLine)));
  check("all lines covered", covered(longFn, huge.chunks).length === 0);

  console.log("TypeScript and Python");
  const tsSrc = ["export interface User { id: number }", "", "export class Repo<T> {", "  add(item: T): void { this.items.push(item); }", "}"].join("\n");
  const ts = await run("a.ts", tsSrc, "TypeScript");
  check("TypeScript: ranges valid, covered, content matches", ranges(ts.chunks, 5) && covered(tsSrc, ts.chunks).length === 0 && contentMatches(tsSrc, ts.chunks));
  const pySrc = [
    "import os", "", "MAX = 10", "",
    "@decorator", "def top(a, b):", '    """Doc."""', ...Array.from({ length: 40 }, (_, i) => `    value_${i} = a + b + ${i}  # padding padding`), "    return a", "",
    "class Service:", "    def run(self):", "        pass",
  ].join("\n");
  const py = await run("a.py", pySrc, "Python");
  const top = py.chunks.find((c) => c.title === "top");
  check("Python: decorated function chunk starts at its decorator (line 5)", top?.startLine === 5, JSON.stringify(top && [top.startLine, top.endLine]));
  check("Python: covered, no overlap, content matches", covered(pySrc, py.chunks).length === 0 && noOverlap(py.chunks) && contentMatches(pySrc, py.chunks));

  console.log("Other file types and fallbacks");
  const md = lineChunks(["# One", ...Array.from({ length: 20 }, (_, i) => `Paragraph line number ${i} with text.`), "# Two", "More text"], "Markdown");
  check("Markdown splits at headings and uses them as titles", md.length === 2 && md[0].title === "One" && md[1].title === "Two", md.map((c) => c.title).join(" | "));
  const go = await run("main.go", "package main\n\nfunc main() {}\n", "Go");
  check("Go file (no grammar) gets line-based chunks", go.status === "skipped" && go.chunks.length === 1 && go.chunks[0].kind === "lines");
  check("JSON and unknown files get no chunks", (await run("a.json", '{"a":1}', "JSON")).chunks.length === 0 && (await run("a.bin", "xx", "Other")).chunks.length === 0);
  const bad = await run("bad.js", "export function ok() {}\nfunction ( {{{\nconst z = 1;\n");
  check("syntax errors: still chunked and covered", bad.status === "errors" && bad.chunks.length > 0 && covered("export function ok() {}\nfunction ( {{{\nconst z = 1;\n", bad.chunks).length === 0);

  console.log("Edge cases");
  check("empty file → no chunks", (await run("e.js", "")).chunks.length === 0);
  check("whitespace-only file → no chunks", (await run("w.js", "\n\n   \n")).chunks.length === 0);
  const crlfSrc = "const a = 1;\r\nconst b = 2;\r\n";
  const crlf = await run("c.js", crlfSrc);
  check("Windows line endings leave no \\r in chunk content", crlf.chunks.length === 1 && !crlf.chunks[0].content.includes("\r"));
  const longLine = await run("l.js", `const s = "${"x".repeat(20000)}";\n`);
  check("one enormous line is capped", longLine.chunks.length === 1 && longLine.chunks[0].charCount <= LIMITS.hardMax, `${longLine.chunks[0]?.charCount}`);
  const same = await run("h.js", "export function f() { return 1; }\n");
  const same2 = await run("h2.js", "export function f() { return 1; }\n");
  const other = await run("h3.js", "export function f() { return 2; }\n");
  check("content hash: equal text → equal hash, different text → different hash", same.chunks[0].contentHash === same2.chunks[0].contentHash && same.chunks[0].contentHash !== other.chunks[0].contentHash);
  check("token estimate is positive", same.chunks[0].tokenEstimate > 0);

  console.log("Scale");
  const many = Array.from({ length: 3000 }, (_, n) => `export function f${n}(a) { return a + ${n}; }`).join("\n");
  const t0 = performance.now();
  const manyR = await run("many.js", many);
  check(`3,000 functions chunked (${Math.round(performance.now() - t0)} ms, ${manyR.chunks.length} chunks)`, withinLimits(manyR.chunks) && noOverlap(manyR.chunks) && covered(many, manyR.chunks).length === 0);

  console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed ✔");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("Check crashed:", err);
  process.exit(1);
});