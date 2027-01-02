import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pool, query } from "../../db/pool.js";
import { syncInventory } from "../intelligence/inventory.js";
import { runIntelligence } from "../intelligence/pipeline.js";
import { scanRepository } from "../repos/ingestion/walker.js";
import { fileCycles, fileGraph, fileNeighbors, findCycles, impactFile, impactSymbol, reverseAdjacency, symbolGraph, traverse } from "./graph.js";

let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) console.log(`  ✔ ${name}`);
  else { failed++; console.log(`  ✘ ${name} ${detail}`); }
};
const fails = (promise) => promise.then(() => null, (e) => e);

const FILES = {
  "src/animals.js": [
    "export class Animal {",
    '  speak() { return "..."; }',
    '  name() { return "animal"; }',
    "}",
    "",
    "export function makeNoise(a) {",
    "  return a.speak();",
    "}",
  ].join("\n"),
  "src/dog.js": [
    'import { Animal, makeNoise as noise } from "./animals.js";',
    'import * as util from "./util.js";',
    "",
    "export class Dog extends Animal {",
    "  speak() {",
    "    return super.name() + this.bark();",
    "  }",
    '  bark() { return util.shout("woof"); }',
    "}",
    "",
    "export function run() {",
    "  const d = new Dog();",
    "  noise(d);",
    "  return helper();",
    "}",
    "",
    "function helper() { return 1; }",
  ].join("\n"),
  "src/util.js": "export function shout(s) { return s.toUpperCase(); }\n",
  "src/index.js": 'export * from "./dog.js";\n',
  "src/main.js": 'import { run } from "./index.js";\nrun();\n',
  "src/types.ts": ["export interface A { x: number }", "export interface B extends A { y: number }", "export class C implements B { x = 1; y = 2 }"].join("\n"),
  "app/base.py": "class Base:\n    def hello(self):\n        return 1\n",
  "app/child.py": ["from .base import Base", "from . import tools", "", "class Child(Base):", "    def greet(self):", "        self.hello()", "        tools.helper()"].join("\n"),
  "app/tools.py": "def helper():\n    return 2\n",
};

async function main() {
  console.log("Algorithms (pure)");
  const chain = new Map([["a", ["b"]], ["b", ["c"]], ["c", ["d"]], ["x", ["b"]]]);
  const t = traverse({ start: "a", adjacency: chain, maxDepth: 2 });
  check("traverse follows edges breadth-first and records depth and via", t.affected.map((n) => `${n.id}:${n.depth}:${n.via}`).join() === "b:1:a,c:2:b", JSON.stringify(t.affected));
  check("traverse reports more nodes beyond maxDepth (deeper)", t.deeper === true && t.truncated === false);
  const capped = traverse({ start: "a", adjacency: new Map([["a", ["b", "c", "d", "e"]]]), maxNodes: 2 });
  check("traverse stops at maxNodes and says so", capped.affected.length === 2 && capped.truncated === true);
  const diamond = traverse({ start: "a", adjacency: new Map([["a", ["b", "c"]], ["b", ["d"]], ["c", ["d"]]]) });
  check("a node reachable two ways is listed once, at its shortest distance", diamond.affected.filter((n) => n.id === "d").length === 1 && diamond.affected.find((n) => n.id === "d").depth === 2);
  check("traverse survives a cycle", traverse({ start: "a", adjacency: new Map([["a", ["b"]], ["b", ["a"]]]) }).affected.length === 1);
  check("reverseAdjacency answers 'who depends on X'", reverseAdjacency([{ from: "a", to: "b" }, { from: "c", to: "b" }]).get("b").join() === "a,c");

  const cyc = findCycles(["a", "b", "c", "d", "e", "f", "g"], [
    { from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }, { from: "d", to: "a" },
    { from: "e", to: "f" }, { from: "f", to: "e" }, { from: "g", to: "g" },
  ]);
  check("findCycles finds the 3-cycle and the 2-cycle, largest first", cyc.length === 2 && cyc[0].slice().sort().join() === "a,b,c" && cyc[1].slice().sort().join() === "e,f", JSON.stringify(cyc));
  check("a node that only points into a cycle, and a self-loop, are not cycles", !cyc.flat().includes("d") && !cyc.flat().includes("g"));
  const ids = Array.from({ length: 60000 }, (_, i) => `n${i}`);
  const t0 = performance.now();
  const long = findCycles(ids, ids.slice(1).map((id, i) => ({ from: ids[i], to: id })));
  check(`a 60,000-node chain needs no recursion (${Math.round(performance.now() - t0)} ms)`, long.length === 0);
  const ring = findCycles(ids, [...ids.slice(1).map((id, i) => ({ from: ids[i], to: id })), { from: ids[59999], to: ids[0] }]);
  check("…and a 60,000-node ring is one cycle", ring.length === 1 && ring[0].length === 60000);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "orynt-graph-"));
  let userId = null;
  try {
    for (const [p, text] of Object.entries(FILES)) {
      await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true });
      await fs.writeFile(path.join(root, p), text);
    }
    const [user] = await query(
      `INSERT INTO users (name, email, password_hash, email_verified_at) VALUES ('Graph Check', $1, 'x', now()) RETURNING id`,
      [`graph-check-${randomUUID()}@example.invalid`],
    );
    userId = user.id;
    const [repo] = await query(`INSERT INTO repositories (user_id, name, source_type) VALUES ($1, 'graph-check', 'zip') RETURNING id`, [userId]);
    const [other] = await query(`INSERT INTO repositories (user_id, name, source_type) VALUES ($1, 'other', 'zip') RETURNING id`, [userId]);
    const repositoryId = repo.id;
    const resync = async () => {
      await syncInventory(repositoryId, await scanRepository(root, 1000));
      return runIntelligence({ repositoryId, root });
    };
    await resync();
    const sid = async (qn) => (await query(`SELECT id FROM code_symbols WHERE repository_id = $1 AND qualified_name = $2`, [repositoryId, qn]))[0]?.id;
    const names = (list) => list.map((x) => x.qualifiedName).sort().join();

    console.log("File graph");
    const g = await fileGraph({ repositoryId });
    const byPath = Object.fromEntries(g.nodes.map((n) => [n.path, n]));
    const edge = (from, to) => g.edges.find((e) => e.source === byPath[from]?.id && e.target === byPath[to]?.id);
    check("connected files are nodes; the isolated types.ts is hidden", Boolean(byPath["src/dog.js"]) && Boolean(byPath["app/child.py"]) && !byPath["src/types.ts"], Object.keys(byPath).join());
    check("edge dog.js → animals.js carries the import and the inheritance counts", edge("src/dog.js", "src/animals.js")?.imports === 1 && edge("src/dog.js", "src/animals.js").inherits >= 1 && edge("src/dog.js", "src/animals.js").weight >= 2, JSON.stringify(edge("src/dog.js", "src/animals.js")));
    check("every edge joins two listed nodes, and no node appears twice", g.edges.every((e) => g.nodes.some((n) => n.id === e.source) && g.nodes.some((n) => n.id === e.target)) && new Set(g.nodes.map((n) => n.id)).size === g.nodes.length);
    check("dependents / dependencies are counted (animals.js ← dog.js; dog.js → animals.js, util.js)", byPath["src/animals.js"].dependents === 1 && byPath["src/dog.js"].dependencies === 2, JSON.stringify([byPath["src/animals.js"], byPath["src/dog.js"]]));
    check("symbolCount and reference data are present", byPath["src/dog.js"].symbolCount >= 5 && byPath["src/dog.js"].label === "dog.js");
    check("totals describe the whole repository", g.totals.files === 9 && g.totals.shown === g.nodes.length && g.truncated === false, JSON.stringify(g.totals));
    check("isolated=true also returns types.ts", Boolean((await fileGraph({ repositoryId, includeIsolated: true })).nodes.find((n) => n.path === "src/types.ts")));
    const two = await fileGraph({ repositoryId, limit: 2 });
    check("limit=2 → 2 nodes, truncated, edges only between them", two.nodes.length === 2 && two.truncated && two.edges.every((e) => two.nodes.some((n) => n.id === e.source) && two.nodes.some((n) => n.id === e.target)));
    const app = await fileGraph({ repositoryId, prefix: "app/" });
    check("folder filter: only app/ files and links", app.nodes.length > 0 && app.nodes.every((n) => n.path.startsWith("app/")) && app.edges.length >= 2);

    console.log("Neighbours");
    const nb = await fileNeighbors({ repositoryId, path: "src/dog.js" });
    check("dog.js depends on animals.js and util.js", nb.dependencies.map((d) => d.path).sort().join() === "src/animals.js,src/util.js", nb.dependencies.map((d) => d.path).join());
    check("dog.js is depended on by index.js and main.js", nb.dependents.map((d) => d.path).sort().join() === "src/index.js,src/main.js", nb.dependents.map((d) => d.path).join());
    check("an unknown file is a 404", (await fails(fileNeighbors({ repositoryId, path: "nope.js" })))?.status === 404);

    console.log("File impact");
    const imp = await impactFile({ repositoryId, path: "src/animals.js", depth: 3 });
    const at = Object.fromEntries(imp.affected.map((a) => [a.path, a]));
    check("animals.js: dog.js at 1 step, index.js and main.js at 2", at["src/dog.js"]?.depth === 1 && at["src/index.js"]?.depth === 2 && at["src/main.js"]?.depth === 2 && imp.total === 3, JSON.stringify(imp.affected.map((a) => `${a.path}:${a.depth}`)));
    check("each affected file names the file it was reached through", at["src/index.js"].via === "src/dog.js" && at["src/dog.js"].via === "src/animals.js");
    check("byDepth, percentOfRepo and the target are reported", imp.byDepth[1] === 1 && imp.byDepth[2] === 2 && imp.percentOfRepo > 0 && imp.target.path === "src/animals.js", JSON.stringify(imp.byDepth));
    const shallow = await impactFile({ repositoryId, path: "src/animals.js", depth: 1 });
    check("depth=1 → only dog.js, and says there is more beyond", shallow.total === 1 && shallow.deeper === true);
    check("a leaf file affects nothing", (await impactFile({ repositoryId, path: "src/main.js" })).total === 0);
    check("a Python file: base.py affects child.py", (await impactFile({ repositoryId, path: "app/base.py" })).affected.map((a) => a.path).join() === "app/child.py");
    check("an unknown file is a 404", (await fails(impactFile({ repositoryId, path: "nope.js" })))?.status === 404);

    console.log("Symbol impact");
    const shout = await impactSymbol({ repositoryId, symbolId: await sid("shout") });
    check("shout → Dog.bark (1) → Dog.speak (2)", shout.affected.map((a) => `${a.qualifiedName}:${a.depth}`).join() === "Dog.bark:1,Dog.speak:2", JSON.stringify(shout.affected.map((a) => `${a.qualifiedName}:${a.depth}`)));
    check("each affected symbol names its route and has real lines", shout.affected[1].via === "Dog.bark" && shout.affected[0].relation === "calls" && shout.affected.every((a) => a.startLine >= 1 && a.path.endsWith(".js")));
    const animal = await impactSymbol({ repositoryId, symbolId: await sid("Animal"), depth: 3 });
    const animalAt = Object.fromEntries(animal.affected.map((a) => [a.qualifiedName, a]));
    check("changing the Animal class: Dog (extends) and Dog.speak (super.name) at 1, run at 2", animalAt.Dog?.depth === 1 && animalAt["Dog.speak"]?.depth === 1 && animalAt.run?.depth === 2, JSON.stringify(animal.affected.map((a) => `${a.qualifiedName}:${a.depth}`)));
    check("the relation kind is kept (extends)", animalAt.Dog?.relation === "extends");
    check("module-level callers are reported separately (main.js runs run())", animal.topLevel.some((x) => x.path === "src/main.js" && x.target === "run" && x.line === 2), JSON.stringify(animal.topLevel));
    check("total and files are counted", animal.total === 3 && animal.files >= 2, `${animal.total} ${animal.files}`);
    const limited = await impactSymbol({ repositoryId, symbolId: await sid("Animal"), depth: 1 });
    check("depth=1 stops early and reports deeper", limited.total === 2 && limited.deeper === true && limited.byDepth[1] === 2, JSON.stringify({ t: limited.total, d: limited.deeper }));
    check("a symbol nobody uses affects nothing", (await impactSymbol({ repositoryId, symbolId: await sid("Dog.speak") })).total === 0);
    check("a symbol from another repository is a 404", (await fails(impactSymbol({ repositoryId: other.id, symbolId: await sid("shout") })))?.status === 404);

    console.log("Symbol graph");
    const sg = await symbolGraph({ repositoryId, path: "src/dog.js", depth: 1 });
    const sn = Object.fromEntries(sg.nodes.map((n) => [n.qualifiedName, n]));
    check("all symbols of dog.js are nodes, flagged as the start", ["Dog", "Dog.speak", "Dog.bark", "run", "helper"].every((n) => sn[n]?.isStart));
    check("1 hop reaches symbols in other files (Animal, Animal.name, shout, makeNoise)", ["Animal", "Animal.name", "shout", "makeNoise"].every((n) => sn[n] && !sn[n].isStart), Object.keys(sn).join());
    const ext = sg.edges.find((e) => e.source === sn.Dog.id && e.target === sn.Animal.id);
    check("Dog —extends→ Animal is an edge", ext?.kind === "extends", JSON.stringify(sg.edges.map((e) => e.kind)));
    check("every edge joins two returned nodes, no self edges", sg.edges.every((e) => sg.nodes.some((n) => n.id === e.source) && sg.nodes.some((n) => n.id === e.target) && e.source !== e.target));
    check("nodes carry a path:start-end reference", /^src\/dog\.js:\d+-\d+$/.test(sn.Dog.reference));
    const one = await symbolGraph({ repositoryId, symbolId: await sid("shout"), depth: 1 });
    check("a single symbol: shout and its caller Dog.bark", names(one.nodes) === "Dog.bark,shout", names(one.nodes));
    const capped2 = await symbolGraph({ repositoryId, path: "src/dog.js", depth: 1, limit: 3 });
    check("limit caps the node count and sets truncated", capped2.nodes.length <= 3 && capped2.truncated === true);
    check("an unknown file or a foreign symbol is a 404", (await fails(symbolGraph({ repositoryId, path: "nope.js" })))?.status === 404 && (await fails(symbolGraph({ repositoryId: other.id, symbolId: await sid("shout") })))?.status === 404);

    console.log("Cycles");
    check("no circular dependencies yet", (await fileCycles({ repositoryId })).total === 0);
    await fs.writeFile(path.join(root, "src/cyc1.js"), 'import { b } from "./cyc2.js";\nexport function a() { return b(); }\n');
    await fs.writeFile(path.join(root, "src/cyc2.js"), 'import { a } from "./cyc1.js";\nexport function b() { return a(); }\n');
    await resync();
    const cy = await fileCycles({ repositoryId });
    check("two files importing each other form one cycle", cy.total === 1 && cy.cycles[0].size === 2 && cy.cycles[0].files.map((f) => f.path).join() === "src/cyc1.js,src/cyc2.js", JSON.stringify(cy));
    const cycImpact = await impactFile({ repositoryId, path: "src/cyc1.js" });
    check("impact through a cycle terminates and lists the other file once", cycImpact.affected.map((a) => a.path).join() === "src/cyc2.js", JSON.stringify(cycImpact.affected));

    console.log("Cleanup");
    await query(`DELETE FROM users WHERE id = $1`, [userId]);
    userId = null;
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