import { grammarFor } from "./languages.js";
import { cleanSource, parseFile, withTree } from "./parse.js";

let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) console.log(`  ✔ ${name}`);
  else { failed++; console.log(`  ✘ ${name} ${detail}`); }
};
const parse = (path, source) => parseFile({ path, source });

async function main() {
  console.log("extension → grammar");
  const map = {
    "a.js": "javascript", "a.jsx": "javascript", "a.mjs": "javascript", "a.cjs": "javascript",
    "a.ts": "typescript", "a.mts": "typescript", "types/a.d.ts": "typescript",
    "a.tsx": "tsx", "pkg/mod.py": "python", "stubs/a.pyi": "python", "UPPER.PY": "python",
    "README.md": null, "main.go": null, "Dockerfile": null, "noext": null,
  };
  for (const [file, want] of Object.entries(map)) check(`${file} → ${want}`, grammarFor(file) === want, `got ${grammarFor(file)}`);

  console.log("valid code parses cleanly");
  const cases = [
    ["a.js", "export function add(a, b) { return a + b; }\nconst x = async () => { await 1; };\n"],
    ["a.jsx", "const App = () => <div className=\"x\">{1 + 1}</div>;\n"],
    ["a.js", "const fs = require('fs');\nmodule.exports = { fs };\n"],
    ["a.ts", "export interface User<T> { id: number; data: T }\nenum Role { A, B }\nfunction f<T>(x: T): T { return x; }\n"],
    ["a.tsx", "export const App = ({ n }: { n: number }) => <div>{n}</div>;\n"],
    ["a.py", "import os\n\n@decorator\nasync def f(a: int = 1) -> str:\n    return f\"{a}\"\n\nclass A:\n    def m(self):\n        pass\n"],
  ];
  for (const [path, src] of cases) {
    const r = await parse(path, src);
    check(`${path}: ${src.split("\n")[0].slice(0, 50)}`, r.status === "ok", `${r.status} ${JSON.stringify(r.errors)} ${r.error ?? ""}`);
  }
  const js = await parse("a.js", "const a = 1;\n");
  check("root node type is program (JS) / module (Python)", js.rootType === "program" && (await parse("a.py", "x = 1\n")).rootType === "module");

  console.log("syntax errors are reported with line numbers, never thrown");
  const badJs = await parse("bad.js", "const a = 1;\nfunction ( {{{\nconst b = 2;\n");
  check("JS: status is errors", badJs.status === "errors", badJs.status);
  check("JS: error line is 2 or 3", badJs.errors.length > 0 && badJs.errors[0].line >= 2 && badJs.errors[0].line <= 3, JSON.stringify(badJs.errors));
  const badPy = await parse("bad.py", "x = 1\ndef f(:\n    pass\n");
  check("Python: status is errors", badPy.status === "errors" && badPy.errors.length > 0, JSON.stringify(badPy));
  const badTs = await parse("bad.ts", "interface A {\n  id: number\n\nconst x = ;\n");
  check("TypeScript: status is errors", badTs.status === "errors", badTs.status);
  const uni = await parse("u.js", "const s = '😀你好';\nfoo(;\n");
  check("Unicode before the error does not shift the line number", uni.status === "errors" && uni.errors[0].line >= 2 && uni.errors[0].line <= 3, JSON.stringify(uni.errors));

  console.log("unusual files");
  const crlf = await parse("c.js", "\uFEFFconst a = 1;\r\nconst b = 2;\r\n");
  check("BOM + Windows line endings parse cleanly, 3 lines", crlf.status === "ok" && crlf.lineCount === 3, `${crlf.status} ${crlf.lineCount}`);
  check("NUL bytes are removed", cleanSource("a\u0000b") === "ab");
  check("file with a NUL byte still parses", (await parse("n.js", "const a = 1;\u0000\n")).status === "ok");
  const empty = await parse("e.js", "");
  check("empty file is ok", empty.status === "ok" && empty.errors.length === 0, empty.status);
  check("unsupported files are skipped, not failed", (await parse("README.md", "# hi")).status === "skipped" && (await parse("x.go", "package x")).status === "skipped");

  console.log("withTree");
  const out = await withTree({ path: "a.js", source: "function f() {}\nfunction g() {}\n" }, ({ root, lines, grammar }) => ({
    kinds: root.namedChildren.map((n) => n.type), n: lines.length, grammar,
  }));
  check("hands the tree to the callback and returns its result", out.kinds.join() === "function_declaration,function_declaration" && out.n === 3 && out.grammar === "javascript", JSON.stringify(out));
  let propagated = false;
  try { await withTree({ path: "a.js", source: "x" }, () => { throw new Error("boom"); }); } catch (e) { propagated = e.message === "boom"; }
  check("callback errors propagate (and the tree is still freed)", propagated);
  const unsupported = await withTree({ path: "a.go", source: "x" }, () => 1).then(() => false, () => true);
  check("unsupported file is rejected", unsupported);

  console.log("scale");
  const big = Array.from({ length: 5000 }, (_, n) => `function f${n}(a, b) { return a + b + ${n}; }`).join("\n");
  const bigR = await parse("big.js", big);
  check(`5,000-function file parses (${Math.round(bigR.ms)} ms)`, bigR.status === "ok" && bigR.topLevelNodes === 5000 && bigR.ms < 5000, `${bigR.status} nodes=${bigR.topLevelNodes} ms=${bigR.ms}`);
  let allOk = true;
  for (let i = 0; i < 300; i++) if ((await parse("l.py", "def f():\n    return 1\n")).status !== "ok") allOk = false;
  check("300 repeated parses stay healthy (no leak crash)", allOk);

  console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed ✔");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("Check crashed:", err);
  process.exit(1);
});