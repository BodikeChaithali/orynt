import { extractFile } from "./extract.js";

let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) console.log(`  ✔ ${name}`);
  else { failed++; console.log(`  ✘ ${name} ${detail}`); }
};
const sym = (r, q) => r.symbols.find((s) => s.qualifiedName === q);
const src = (r, s) => r.imports.find((i) => i.source === s);

const JS = [
  'import express from "express";',            // 1
  'import { a, b as c } from "./utils.js";',    // 2
  'const fs = require("node:fs");',             // 3
  "",                                           // 4
  "/** Adds two numbers. */",                   // 5
  "export function add(x, y) {",                // 6
  "  return x + y;",                            // 7
  "}",                                          // 8
  "",                                           // 9
  "export const mul = (x, y) => x * y;",        // 10
  "",                                           // 11
  "class Greeter {",                            // 12
  "  constructor(name) { this.name = name; }",  // 13
  "  async greet() {",                          // 14
  '    return "hi " + this.name;',              // 15
  "  }",                                        // 16
  "}",                                          // 17
  "",                                           // 18
  "module.exports = { Greeter };",              // 19
].join("\n");

const TS = [
  "export interface User { id: number; name: string }",
  "export type Id = number | string;",
  "export enum Role { Admin, User }",
  "export default class Repo<T> {",
  "  private items: T[] = [];",
  "  add(item: T): void { this.items.push(item); }",
  "}",
].join("\n");

const PY = [
  "import os",                              // 1
  "from .helpers import util, other as o",  // 2
  "from . import models",                   // 3
  "",                                       // 4
  "MAX_SIZE = 10",                          // 5
  "",                                       // 6
  "@decorator",                             // 7
  "def top(a, b):",                         // 8
  '    """Top docstring."""',               // 9
  "    return a + b",                       // 10
  "",                                       // 11
  "class Service:",                         // 12
  "    def run(self):",                     // 13
  "        pass",                           // 14
  "",                                       // 15
  "    async def stop(self):",              // 16
  "        pass",                           // 17
].join("\n");

async function main() {
  console.log("JavaScript symbols");
  const js = await extractFile({ path: "a.js", source: JS });
  check("status ok", js.status === "ok", js.status);
  const add = sym(js, "add");
  check("function add, lines 6-8, exported", add?.kind === "function" && add.startLine === 6 && add.endLine === 8 && add.exported, JSON.stringify(add));
  check("JSDoc attached, and its start line recorded", add?.doc?.includes("Adds two numbers") && add.docStartLine === 5, JSON.stringify(add));
  check("signature is the declaration line", add?.signature === "export function add(x, y)", add?.signature);
  const mul = sym(js, "mul");
  check("arrow function mul is a function on line 10", mul?.kind === "function" && mul.startLine === 10 && mul.endLine === 10, JSON.stringify(mul));
  const g = sym(js, "Greeter");
  check("class Greeter lines 12-17, exported via module.exports", g?.kind === "class" && g.startLine === 12 && g.endLine === 17 && g.exported, JSON.stringify(g));
  const greet = sym(js, "Greeter.greet");
  check("async method Greeter.greet, lines 14-16", greet?.kind === "method" && greet.isAsync && greet.startLine === 14 && greet.endLine === 16, JSON.stringify(greet));
  check("method points at its class (parentId)", greet?.parentId === g?.id);
  check("require() is not listed as a variable", !sym(js, "fs"));

  console.log("JavaScript imports");
  check("import express", src(js, "express")?.kind === "import" && src(js, "express").names.join() === "default" && src(js, "express").line === 1);
  check("named imports a, b", src(js, "./utils.js")?.names.join() === "a,b" && src(js, "./utils.js").line === 2);
  check("require('node:fs') on line 3", src(js, "node:fs")?.kind === "require" && src(js, "node:fs").line === 3);

  console.log("More JavaScript patterns");
  const more = await extractFile({
    path: "m.js",
    source: [
      "export * from './all.js';",                       // 1
      "export { x } from './x.js';",                     // 2
      "const lazy = () => import('./lazy.js');",         // 3
      "exports.helper = function () { return 1; };",     // 4
      "export default () => 42;",                        // 5
      "const text = \"import nope from 'nope'\";",       // 6
      "// import ghost from 'ghost'",                    // 7
    ].join("\n"),
  });
  check("export * from", src(more, "./all.js")?.kind === "export-from" && src(more, "./all.js").names.join() === "*");
  check("export { x } from", src(more, "./x.js")?.names.join() === "x");
  check("dynamic import()", src(more, "./lazy.js")?.kind === "dynamic");
  check("exports.helper is an exported function", sym(more, "helper")?.kind === "function" && sym(more, "helper").exported);
  check("export default arrow function", sym(more, "default")?.kind === "function" && sym(more, "default").exported);
  check("imports inside strings and comments are ignored", !src(more, "nope") && !src(more, "ghost"));

  console.log("TypeScript");
  const ts = await extractFile({ path: "a.ts", source: TS });
  check("status ok", ts.status === "ok", ts.status);
  check("interface User, exported", sym(ts, "User")?.kind === "interface" && sym(ts, "User").exported);
  check("type Id", sym(ts, "Id")?.kind === "type");
  check("enum Role", sym(ts, "Role")?.kind === "enum");
  check("class Repo + method Repo.add", sym(ts, "Repo")?.kind === "class" && sym(ts, "Repo.add")?.kind === "method", ts.symbols.map((s) => s.qualifiedName).join());
  const tsx = await extractFile({ path: "c.tsx", source: "export const App = () => <div>hi</div>;\n" });
  check("TSX arrow component is a function", sym(tsx, "App")?.kind === "function" && tsx.status === "ok", `${tsx.status} ${JSON.stringify(tsx.symbols)}`);

  console.log("Python");
  const py = await extractFile({ path: "a.py", source: PY });
  check("status ok", py.status === "ok", py.status);
  check("constant MAX_SIZE on line 5", sym(py, "MAX_SIZE")?.kind === "constant" && sym(py, "MAX_SIZE").startLine === 5);
  const top = sym(py, "top");
  check("decorated function top, lines 7-10", top?.kind === "function" && top.startLine === 7 && top.endLine === 10, JSON.stringify(top));
  check("docstring and decorator captured", top?.doc === "Top docstring." && top.signature.startsWith("@decorator"), JSON.stringify(top));
  const svc = sym(py, "Service");
  check("class Service, lines 12-17", svc?.kind === "class" && svc.startLine === 12 && svc.endLine === 17, JSON.stringify(svc));
  check("method Service.run, async method Service.stop", sym(py, "Service.run")?.kind === "method" && sym(py, "Service.stop")?.isAsync === true);
  check("methods point at their class", sym(py, "Service.run")?.parentId === svc?.id);
  check("private names are not exported", (await extractFile({ path: "p.py", source: "def _hidden():\n    pass\n" })).symbols[0].exported === false);
  check("import os", src(py, "os")?.kind === "import" && src(py, "os").line === 1);
  check("from .helpers import util, other", src(py, ".helpers")?.kind === "from-import" && src(py, ".helpers").names.join() === "util,other");
  check("from . import models", src(py, ".")?.names.join() === "models");
  const nested = await extractFile({ path: "n.py", source: "def f():\n    import json\n    return json\n" });
  check("import inside a function is found", src(nested, "json")?.line === 2);

  console.log("Robustness");
  const bad = await extractFile({ path: "bad.js", source: "export function ok() {}\nfunction ( {{{\n" });
  check("syntax errors: status errors, valid parts still extracted", bad.status === "errors" && Boolean(sym(bad, "ok")), `${bad.status} ${bad.symbols.map((s) => s.name)}`);
  check("empty file: no symbols, no crash", (await extractFile({ path: "e.js", source: "" })).symbols.length === 0);
  check("unsupported file is skipped", (await extractFile({ path: "x.go", source: "package x" })).status === "skipped");
  const all = [js, more, ts, tsx, py, nested];
  check("every symbol has startLine ≤ endLine and both ≥ 1", all.every((r) => r.symbols.every((s) => s.startLine >= 1 && s.startLine <= s.endLine)));
  check("every symbol id is unique", new Set(all.flatMap((r) => r.symbols.map((s) => s.id))).size === all.flatMap((r) => r.symbols).length);
  const big = Array.from({ length: 3000 }, (_, n) => `export function f${n}(a) { return a + ${n}; }`).join("\n");
  const t0 = performance.now();
  const bigR = await extractFile({ path: "big.js", source: big });
  check(`3,000 functions extracted (${Math.round(performance.now() - t0)} ms)`, bigR.symbols.length === 3000 && bigR.symbols[2999].startLine === 3000);

  console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed ✔");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("Check crashed:", err);
  process.exit(1);
});