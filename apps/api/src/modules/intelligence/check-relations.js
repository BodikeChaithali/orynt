import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pool, query } from "../../db/pool.js";
import { scanRepository } from "../repos/ingestion/walker.js";
import { analyzeFile } from "./analyze.js";
import { syncInventory } from "./inventory.js";
import { runIntelligence } from "./pipeline.js";

let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) console.log(`  ✔ ${name}`);
  else { failed++; console.log(`  ✘ ${name} ${detail}`); }
};

const FILES = {
  "src/animals.js": [
    "export class Animal {",                      // 1
    '  speak() { return "..."; }',                // 2
    '  name() { return "animal"; }',              // 3
    "}",                                          // 4
    "",                                           // 5
    "export function makeNoise(a) {",             // 6
    "  return a.speak();",                        // 7
    "}",                                          // 8
  ].join("\n"),
  "src/dog.js": [
    'import { Animal, makeNoise as noise } from "./animals.js";', // 1
    'import * as util from "./util.js";',                         // 2
    "",                                                           // 3
    "export class Dog extends Animal {",                          // 4
    "  speak() {",                                                // 5
    "    return super.name() + this.bark();",                     // 6
    "  }",                                                        // 7
    '  bark() { return util.shout("woof"); }',                    // 8
    "}",                                                          // 9
    "",                                                           // 10
    "export function run() {",                                    // 11
    "  const d = new Dog();",                                     // 12
    "  noise(d);",                                                // 13
    "  return helper();",                                         // 14
    "}",                                                          // 15
    "",                                                           // 16
    "function helper() { return 1; }",                            // 17
  ].join("\n"),
  "src/util.js": "export function shout(s) { return s.toUpperCase(); }\n",
  "src/index.js": 'export * from "./dog.js";\n',
  "src/main.js": 'import { run } from "./index.js";\nrun();\n',
  "src/types.ts": [
    "export interface A { x: number }",
    "export interface B extends A { y: number }",
    "export class C implements B { x = 1; y = 2 }",
  ].join("\n"),
  "app/base.py": "class Base:\n    def hello(self):\n        return 1\n",
  "app/child.py": [
    "from .base import Base",       // 1
    "from . import tools",          // 2
    "",                             // 3
    "class Child(Base):",           // 4
    "    def greet(self):",         // 5
    "        self.hello()",         // 6
    "        tools.helper()",       // 7
    '        print("x")',           // 8
  ].join("\n"),
  "app/tools.py": "def helper():\n    return 2\n",
};

const findRel = (rels, kind, name, qualifier = null) =>
  rels.find((r) => r.kind === kind && r.name === name && (r.qualifier ?? null) === qualifier);

async function main() {
  console.log("Extraction: heritage, calls and import bindings");
  const dog = await analyzeFile({ path: "src/dog.js", language: "JavaScript", source: FILES["src/dog.js"] });
  const sym = Object.fromEntries(dog.symbols.map((s) => [s.qualifiedName, s]));
  check("Dog extends Animal is recorded, from Dog", findRel(dog.relations, "extends", "Animal")?.fromSymbolId === sym.Dog?.id, JSON.stringify(dog.relations));
  const superCall = findRel(dog.relations, "calls", "name", "super");
  check("super.name() is a call with qualifier super, from Dog.speak, line 6", superCall?.fromSymbolId === sym["Dog.speak"]?.id && superCall.line === 6, JSON.stringify(superCall));
  check("this.bark() is a call with qualifier this, from Dog.speak", findRel(dog.relations, "calls", "bark", "this")?.fromSymbolId === sym["Dog.speak"]?.id);
  check("util.shout() is attributed to Dog.bark", findRel(dog.relations, "calls", "shout", "util")?.fromSymbolId === sym["Dog.bark"]?.id);
  check("new Dog() is a call, from run", findRel(dog.relations, "calls", "Dog")?.fromSymbolId === sym.run?.id);
  check("noise(d) and helper() are calls from run", findRel(dog.relations, "calls", "noise")?.fromSymbolId === sym.run?.id && findRel(dog.relations, "calls", "helper")?.fromSymbolId === sym.run?.id);
  const bind = dog.imports.find((i) => i.source === "./animals.js")?.bindings;
  check("named import with alias: makeNoise as noise", JSON.stringify(bind) === JSON.stringify([{ imported: "Animal", local: "Animal" }, { imported: "makeNoise", local: "noise" }]), JSON.stringify(bind));
  check("namespace import binding", JSON.stringify(dog.imports.find((i) => i.source === "./util.js")?.bindings) === JSON.stringify([{ imported: "*", local: "util" }]));

  const misc = await analyzeFile({
    path: "m.js", language: "JavaScript",
    source: 'const { a, b: c } = require("./m");\nconst whole = require("./n");\nconsole.log(1);\nMath.max(1, 2);\nfunction f() { g(); g(); g(); }\n',
  });
  check("require() bindings (destructured and whole)", JSON.stringify(misc.imports.find((i) => i.source === "./m")?.bindings) === JSON.stringify([{ imported: "a", local: "a" }, { imported: "b", local: "c" }]) && misc.imports.find((i) => i.source === "./n")?.bindings[0]?.local === "whole", JSON.stringify(misc.imports.map((i) => i.bindings)));
  check("console.log and Math.max are not stored", !misc.relations.some((r) => r.name === "log" || r.name === "max"), JSON.stringify(misc.relations));
  const g = misc.relations.find((r) => r.name === "g");
  check("three identical calls become one row with count 3", misc.relations.filter((r) => r.name === "g").length === 1 && g.count === 3, JSON.stringify(g));
  const jsx = await analyzeFile({ path: "c.jsx", language: "JavaScript", source: 'export const App = () => <Header title="x" />;\nconst b = <div />;\n' });
  check("JSX component <Header /> is a call, lowercase <div /> is not", Boolean(findRel(jsx.relations, "calls", "Header")) && !jsx.relations.some((r) => r.name === "div"), JSON.stringify(jsx.relations));
  const types = await analyzeFile({ path: "src/types.ts", language: "TypeScript", source: FILES["src/types.ts"] });
  check("TypeScript: interface B extends A", Boolean(findRel(types.relations, "extends", "A")), JSON.stringify(types.relations));
  check("TypeScript: class C implements B", Boolean(findRel(types.relations, "implements", "B")), JSON.stringify(types.relations));
  const py = await analyzeFile({ path: "app/child.py", language: "Python", source: FILES["app/child.py"] });
  check("Python: class Child(Base) extends Base", Boolean(findRel(py.relations, "extends", "Base")), JSON.stringify(py.relations));
  check("Python: self.hello() and tools.helper() are calls, print() is not", Boolean(findRel(py.relations, "calls", "hello", "self")) && Boolean(findRel(py.relations, "calls", "helper", "tools")) && !py.relations.some((r) => r.name === "print"), JSON.stringify(py.relations));
  const pyImports = await analyzeFile({ path: "p.py", language: "Python", source: "import os\nimport a.b\nimport x.y as z\nfrom .m import (p, q as r)\n" });
  const pb = pyImports.imports.map((i) => JSON.stringify(i.bindings));
  check("Python import bindings (plain, dotted, aliased, from-import with alias)",
    pb[0] === JSON.stringify([{ imported: "*", local: "os" }]) && pb[1] === "[]" && pb[2] === JSON.stringify([{ imported: "*", local: "z" }]) && pb[3] === JSON.stringify([{ imported: "p", local: "p" }, { imported: "q", local: "r" }]), pb.join(" | "));

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "orynt-rel-"));
  let userId = null;
  try {
    for (const [p, text] of Object.entries(FILES)) {
      await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true });
      await fs.writeFile(path.join(root, p), text);
    }
    const [user] = await query(
      `INSERT INTO users (name, email, password_hash, email_verified_at) VALUES ('Rel Check', $1, 'x', now()) RETURNING id`,
      [`rel-check-${randomUUID()}@example.invalid`],
    );
    userId = user.id;
    const [repo] = await query(`INSERT INTO repositories (user_id, name, source_type) VALUES ($1, 'rel-check', 'zip') RETURNING id`, [userId]);
    const repositoryId = repo.id;
    const resync = async () => {
      await syncInventory(repositoryId, await scanRepository(root, 1000));
      return runIntelligence({ repositoryId, root });
    };
    const loadRels = () =>
      query(
        `SELECT r.kind, r.name, r.qualifier, r.resolved, r.ref_count, ff.path AS "fromPath", fs.qualified_name AS "from",
                ts.qualified_name AS "to", tf.path AS "toPath"
         FROM code_relations r
         JOIN repository_files ff ON ff.id = r.file_id
         LEFT JOIN code_symbols fs ON fs.id = r.from_symbol_id
         LEFT JOIN code_symbols ts ON ts.id = r.to_symbol_id
         LEFT JOIN repository_files tf ON tf.id = r.to_file_id
         WHERE r.repository_id = $1`,
        [repositoryId],
      );
    const loadDeps = () =>
      query(
        `SELECT ff.path AS "from", tf.path AS "to", d.import_count AS imports, d.call_count AS calls, d.inherit_count AS inherits
         FROM file_dependencies d JOIN repository_files ff ON ff.id = d.from_file_id JOIN repository_files tf ON tf.id = d.to_file_id
         WHERE d.repository_id = $1`,
        [repositoryId],
      );
    const rel = (rels, fromPath, from, kind, name, qualifier = null) =>
      rels.find((r) => r.fromPath === fromPath && (r.from ?? null) === from && r.kind === kind && r.name === name && (r.qualifier ?? null) === qualifier);
    const dep = (deps, from, to) => deps.find((d) => d.from === from && d.to === to);

    console.log("Resolution across files");
    const t1 = await resync();
    check("everything was analyzed and relations were stored", t1.analyzed === t1.total && t1.relations > 10, JSON.stringify(t1));
    let rels = await loadRels();
    let r = rel(rels, "src/dog.js", "Dog", "extends", "Animal");
    check("Dog extends → Animal in src/animals.js", r?.resolved && r.to === "Animal" && r.toPath === "src/animals.js", JSON.stringify(r));
    r = rel(rels, "src/dog.js", "Dog.speak", "calls", "name", "super");
    check("super.name() → Animal.name (inherited method)", r?.resolved && r.to === "Animal.name" && r.toPath === "src/animals.js", JSON.stringify(r));
    r = rel(rels, "src/dog.js", "Dog.speak", "calls", "bark", "this");
    check("this.bark() → Dog.bark (same class)", r?.resolved && r.to === "Dog.bark", JSON.stringify(r));
    r = rel(rels, "src/dog.js", "Dog.bark", "calls", "shout", "util");
    check("util.shout() through a namespace import → shout in src/util.js", r?.resolved && r.to === "shout" && r.toPath === "src/util.js", JSON.stringify(r));
    r = rel(rels, "src/dog.js", "run", "calls", "Dog");
    check("new Dog() → the class in the same file", r?.resolved && r.to === "Dog" && r.toPath === "src/dog.js", JSON.stringify(r));
    r = rel(rels, "src/dog.js", "run", "calls", "noise");
    check("noise() resolves through the alias to makeNoise", r?.resolved && r.to === "makeNoise" && r.toPath === "src/animals.js", JSON.stringify(r));
    r = rel(rels, "src/dog.js", "run", "calls", "helper");
    check("helper() → the function later in the same file", r?.resolved && r.to === "helper" && r.toPath === "src/dog.js", JSON.stringify(r));
    r = rel(rels, "src/main.js", null, "calls", "run");
    check("run() in main.js reaches dog.js through the index.js barrel", r?.resolved && r.to === "run" && r.toPath === "src/dog.js", JSON.stringify(r));
    check("module-level calls have no source symbol", r && r.from === null);
    r = rel(rels, "src/types.ts", "B", "extends", "A");
    check("interface B extends A", r?.resolved && r.to === "A", JSON.stringify(r));
    r = rel(rels, "src/types.ts", "C", "implements", "B");
    check("class C implements B", r?.resolved && r.to === "B", JSON.stringify(r));
    r = rel(rels, "app/child.py", "Child", "extends", "Base");
    check("Python: Child extends Base in app/base.py", r?.resolved && r.to === "Base" && r.toPath === "app/base.py", JSON.stringify(r));
    r = rel(rels, "app/child.py", "Child.greet", "calls", "hello", "self");
    check("Python: self.hello() → Base.hello (inherited)", r?.resolved && r.to === "Base.hello", JSON.stringify(r));
    r = rel(rels, "app/child.py", "Child.greet", "calls", "helper", "tools");
    check("Python: tools.helper() through `from . import tools`", r?.resolved && r.to === "helper" && r.toPath === "app/tools.py", JSON.stringify(r));
    r = rel(rels, "src/util.js", "shout", "calls", "toUpperCase", "s");
    check("a call on an unknown variable stays unresolved (no guessing)", r && r.resolved === false && r.toPath === null, JSON.stringify(r));

    console.log("File dependencies");
    let deps = await loadDeps();
    check("dog.js → animals.js (an import plus calls and inheritance)", dep(deps, "src/dog.js", "src/animals.js")?.imports === 1 && dep(deps, "src/dog.js", "src/animals.js").inherits >= 1);
    check("dog.js → util.js", dep(deps, "src/dog.js", "src/util.js")?.imports === 1);
    check("index.js → dog.js and main.js → index.js (imports)", dep(deps, "src/index.js", "src/dog.js")?.imports === 1 && dep(deps, "src/main.js", "src/index.js")?.imports === 1);
    check("main.js → dog.js exists through the call alone (no direct import)", dep(deps, "src/main.js", "src/dog.js")?.imports === 0 && dep(deps, "src/main.js", "src/dog.js").calls >= 1, JSON.stringify(dep(deps, "src/main.js", "src/dog.js")));
    check("Python: child.py → base.py and tools.py", Boolean(dep(deps, "app/child.py", "app/base.py")) && Boolean(dep(deps, "app/child.py", "app/tools.py")));
    check("no file depends on itself", deps.every((d) => d.from !== d.to));

    console.log("Re-running is stable (incremental)");
    const t2 = await resync();
    check("nothing changed → 0 files re-analyzed", t2.analyzed === 0, JSON.stringify(t2));
    check("same number of relations and edges", t2.relations === t1.relations && t2.resolvedRelations === t1.resolvedRelations && t2.fileDependencies === t1.fileDependencies, `${JSON.stringify(t1)} vs ${JSON.stringify(t2)}`);

    console.log("A change in one file re-links the others");
    await fs.writeFile(path.join(root, "src/util.js"), "export function yell(s) { return s.toUpperCase(); }\n");
    const t3 = await resync();
    rels = await loadRels();
    r = rel(rels, "src/dog.js", "Dog.bark", "calls", "shout", "util");
    check("only util.js was re-analyzed", t3.analyzed === 1, JSON.stringify(t3));
    check("util.shout() is now unresolved, but still points at util.js", r && r.resolved === false && r.toPath === "src/util.js" && r.to === null, JSON.stringify(r));
    await fs.writeFile(path.join(root, "src/util.js"), "export function shout(s) { return s.toUpperCase(); }\n");
    await resync();
    rels = await loadRels();
    r = rel(rels, "src/dog.js", "Dog.bark", "calls", "shout", "util");
    check("restoring shout() re-links the unchanged dog.js", r?.resolved && r.to === "shout", JSON.stringify(r));

    console.log("Deleting a file");
    await fs.rm(path.join(root, "app/tools.py"));
    await resync();
    rels = await loadRels();
    deps = await loadDeps();
    r = rel(rels, "app/child.py", "Child.greet", "calls", "helper", "tools");
    check("the call into the deleted file becomes unresolved", r && r.resolved === false && r.toPath === null, JSON.stringify(r));
    check("the edge to the deleted file is gone", !dep(deps, "app/child.py", "app/tools.py") && Boolean(dep(deps, "app/child.py", "app/base.py")));

    console.log("Scale");
    const many = Array.from({ length: 1500 }, (_, n) => `export function f${n}() { return f${n + 1}(); }`).join("\n");
    await fs.writeFile(path.join(root, "src/many.js"), many);
    const t0 = performance.now();
    const t4 = await resync();
    const ms = Math.round(performance.now() - t0);
    rels = await loadRels();
    const chain = rels.filter((x) => x.fromPath === "src/many.js");
    check(`1,500 chained calls analyzed and resolved (${ms} ms)`, chain.length === 1500 && chain.filter((x) => x.resolved).length === 1499 && ms < 20000, `${chain.length} relations, ${chain.filter((x) => x.resolved).length} resolved`);

    console.log("Cascade");
    await query(`DELETE FROM users WHERE id = $1`, [userId]);
    userId = null;
    const [left] = await query(
      `SELECT (SELECT count(*) FROM code_relations WHERE repository_id = $1)::int +
              (SELECT count(*) FROM file_dependencies WHERE repository_id = $1)::int AS n`,
      [repositoryId],
    );
    check("deleting the user removes every relation and edge", left.n === 0, `${left.n} rows left`);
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