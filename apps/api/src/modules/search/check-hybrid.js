import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { env } from "../../config/env.js";
import { pool, query } from "../../db/pool.js";
import { embedRepository } from "../embeddings/embed-repo.js";
import { embeddingInfo } from "../embeddings/client.js";
import { syncInventory } from "../intelligence/inventory.js";
import { runIntelligence } from "../intelligence/pipeline.js";
import { scanRepository } from "../repos/ingestion/walker.js";
import { fuseRankings, searchHybrid } from "./hybrid.js";

let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) console.log(`  ✔ ${name}`);
  else { failed++; console.log(`  ✘ ${name} ${detail}`); }
};

const FILES = {
  "src/auth.js": [
    "/** Looks up a user. */",
    "export function getUserById(id) {",
    "  return db.users.find(id);",
    "}",
    "",
    "export function hashPassword(password) {",
    '  return password.split("").reverse().join("");',
    "}",
  ].join("\n"),
  "app/users.py": "def get_user_by_id(user_id):\n    return USERS.get(user_id)\n",
  "src/billing.js": "export function chargeCard(card, amount) {\n  return gateway.charge(card, amount);\n}\n",
  "README.md": "# Billing\n\nHow to charge a card with the gateway.\n",
};

async function main() {
  console.log("Reciprocal Rank Fusion (pure maths)");
  const I = (id) => ({ id });
  const fused = fuseRankings([
    { name: "keyword", weight: 1, items: [I("x"), I("y"), I("z")] },
    { name: "semantic", weight: 1, items: [I("y"), I("w"), I("x")] },
  ]);
  check("items found by both lists outrank items found by one (y, x, then w, z)", fused.map((e) => e.id).join() === "y,x,w,z", fused.map((e) => e.id).join());
  check("scores follow Σ 1/(60+rank): y = 1/62 + 1/61", Math.abs(fused[0].score - (1 / 62 + 1 / 61)) < 1e-12, `${fused[0].score}`);
  check("ranks and sources are recorded", fused[0].ranks.keyword === 2 && fused[0].ranks.semantic === 1 && fused[0].sources.join() === "keyword,semantic", JSON.stringify(fused[0]));
  const weighted = fuseRankings([
    { name: "keyword", weight: 0.5, items: [I("a")] },
    { name: "semantic", weight: 1, items: [I("b")] },
  ]);
  check("a lower weight lowers an item's score (b before a)", weighted.map((e) => e.id).join() === "b,a");
  const tieA = fuseRankings([{ name: "keyword", weight: 1, items: [I("a")] }, { name: "semantic", weight: 1, items: [I("b")] }]);
  const tieB = fuseRankings([{ name: "semantic", weight: 1, items: [I("b")] }, { name: "keyword", weight: 1, items: [I("a")] }]);
  check("ties are broken deterministically, whatever the input order", tieA.map((e) => e.id).join() === "a,b" && tieB.map((e) => e.id).join() === "a,b");
  check("empty input → empty output", fuseRankings([]).length === 0 && fuseRankings([{ name: "k", weight: 1, items: [] }]).length === 0);
  const dup = fuseRankings([{ name: "keyword", weight: 1, items: [I("a"), I("a")] }]);
  check("an id repeated inside one list counts once", dup.length === 1 && Math.abs(dup[0].score - 1 / 61) < 1e-12);

  console.log("AI service");
  try {
    await embeddingInfo({ fresh: true });
    check("reachable and ready", true);
  } catch (err) {
    console.log(`  ✘ ${err.message}\n\nStart the AI service first (Terminal A).`);
    process.exit(1);
  }

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "orynt-hybrid-"));
  let userId = null;
  const originalUrl = env.AI_SERVICE_URL;
  try {
    for (const [p, text] of Object.entries(FILES)) {
      await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true });
      await fs.writeFile(path.join(root, p), text);
    }
    const [user] = await query(
      `INSERT INTO users (name, email, password_hash, email_verified_at) VALUES ('Hybrid Check', $1, 'x', now()) RETURNING id`,
      [`hybrid-check-${randomUUID()}@example.invalid`],
    );
    userId = user.id;
    const [repo] = await query(`INSERT INTO repositories (user_id, name, source_type) VALUES ($1, 'hybrid-check', 'zip') RETURNING id`, [userId]);
    const repositoryId = repo.id;
    await syncInventory(repositoryId, await scanRepository(root, 1000));
    await runIntelligence({ repositoryId, root });
    const hybrid = (q, extra = {}) => searchHybrid({ repositoryId, q, ...extra });

    console.log("Before any embeddings: hybrid degrades to keyword");
    const early = await hybrid("chargeCard");
    check("semantic is reported as unavailable (NOT_EMBEDDED)", early.semantic.used === false && early.semantic.code === "NOT_EMBEDDED", JSON.stringify(early.semantic));
    check("keyword results are still returned", early.results.length > 0 && early.results[0].path === "src/billing.js", early.results.map((r) => r.path).join());
    check("every result says it came from keyword only", early.results.every((r) => r.sources.join() === "keyword"));
    const strict = await hybrid("chargeCard", { mode: "semantic" }).then(() => null, (e) => e);
    check("semantic mode is a real error (409) when nothing is embedded", strict?.status === 409 && strict.code === "NOT_EMBEDDED", `${strict?.status} ${strict?.code}`);

    await embedRepository({ repositoryId });

    console.log("Hybrid search");
    const h = await hybrid("chargeCard");
    check("semantic is now used", h.semantic.used === true && Boolean(h.semantic.model), JSON.stringify(h.semantic));
    check("the function named chargeCard is first", h.results[0]?.path === "src/billing.js", h.results.map((r) => r.path).join());
    check("it was found by both searches", h.results[0].sources.includes("keyword") && h.results[0].sources.includes("semantic"), JSON.stringify(h.results[0].sources));
    check("results are sorted by fused score, highest first", h.results.every((r, i) => i === 0 || h.results[i - 1].score >= r.score));
    const top = h.results[0];
    const billing = (await fs.readFile(path.join(root, "src/billing.js"), "utf8")).split("\n");
    check("reference is path:start-end", top.reference === `${top.path}:${top.startLine}-${top.endLine}`, top.reference);
    check("matched lines are inside the chunk and equal the real file lines", top.matches.length > 0 && top.matches.every((m) => m.line >= top.startLine && m.line <= top.endLine && billing[m.line - 1].trim() === m.text), JSON.stringify(top.matches));
    const nat = await hybrid("look up a user by id");
    check("a natural-language query finds the user lookup code first", ["src/auth.js", "app/users.py"].includes(nat.results[0]?.path), nat.results.map((r) => r.path).join());

    console.log("Modes, filters and limits");
    const kw = await hybrid("user", { mode: "keyword" });
    check("keyword mode: only keyword sources, semantic not used", kw.results.length > 0 && kw.results.every((r) => r.sources.join() === "keyword") && kw.semantic.used === false);
    const sem = await hybrid("user", { mode: "semantic" });
    check("semantic mode: only semantic sources", sem.results.length > 0 && sem.results.every((r) => r.sources.join() === "semantic") && sem.semantic.used === true);
    check("language filter applies to both searches", (await hybrid("user", { language: "Python" })).results.every((r) => r.path === "app/users.py"));
    check("path filter applies to both searches", (await hybrid("user", { path: "src/" })).results.every((r) => r.path.startsWith("src/")));
    check("limit is respected", (await hybrid("user", { limit: 1 })).results.length === 1);
    const odd = await hybrid("'; DROP TABLE users; --");
    const [{ n }] = await query(`SELECT count(*)::int AS n FROM users`);
    check("injection-style input is harmless", Array.isArray(odd.results) && n >= 1);
    check("a nonsense query does not crash", Array.isArray((await hybrid("zzzqqqxxx")).results));

    console.log("AI service outage (takes about 7 seconds while it retries)");
    env.AI_SERVICE_URL = "http://127.0.0.1:1"; // nothing listens there
    const down = await hybrid("chargeCard");
    env.AI_SERVICE_URL = originalUrl;
    check("semantic is reported as unavailable, not as a crash", down.semantic.used === false && Boolean(down.semantic.reason), JSON.stringify(down.semantic));
    check("keyword results are still returned", down.results[0]?.path === "src/billing.js", down.results.map((r) => r.path).join());
    const back = await hybrid("chargeCard");
    check("search recovers once the service is back", back.semantic.used === true);

    console.log("Cleanup");
    await query(`DELETE FROM users WHERE id = $1`, [userId]);
    userId = null;
  } finally {
    env.AI_SERVICE_URL = originalUrl;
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