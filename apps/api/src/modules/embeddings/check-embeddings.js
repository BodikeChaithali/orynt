import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { env } from "../../config/env.js";
import { pool, query } from "../../db/pool.js";
import { syncInventory } from "../intelligence/inventory.js";
import { runIntelligence } from "../intelligence/pipeline.js";
import { scanRepository } from "../repos/ingestion/walker.js";
import { DIMENSIONS, embedTexts, embeddingInfo } from "./client.js";
import { embedRepository } from "./embed-repo.js";
import { searchVector } from "./vector-search.js";

let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) console.log(`  ✔ ${name}`);
  else { failed++; console.log(`  ✘ ${name} ${detail}`); }
};
const cos = (x, y) => x.reduce((s, v, i) => s + v * y[i], 0);
const post = (body) =>
  fetch(`${env.AI_SERVICE_URL}/embed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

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
  console.log("AI service");
  let info;
  try {
    info = await embeddingInfo({ fresh: true });
  } catch (err) {
    console.log(`  ✘ ${err.message}\n\nStart the AI service first (Terminal A), and check EMBEDDING_PROVIDER in apps/ai-service/.env.`);
    process.exit(1);
  }
  check(`reachable and ready (model ${info.model})`, true);
  check("model id ends with @768", info.model.endsWith("@768"), info.model);
  check("dimensions are 768", info.dimensions === DIMENSIONS);

  console.log("Request validation");
  check("empty list is rejected (422)", (await post({ texts: [] })).status === 422);
  check("101 texts are rejected (422)", (await post({ texts: Array(101).fill("x") })).status === 422);
  check("unknown task is rejected (422)", (await post({ texts: ["x"], task: "bogus" })).status === 422);
  check("a 12,001-character text is rejected (422)", (await post({ texts: ["x".repeat(12001)] })).status === 422);

  console.log("Vectors");
  const docA = "function getUserById(id) { return db.users.find(id); }";
  const docB = "def charge_card(card, amount): return gateway.charge(card, amount)";
  const one = await embedTexts([docA]);
  const two = await embedTexts([docA, docB]);
  const [a1] = one.vectors;
  const [a2, b] = two.vectors;
  check("768 numbers per vector", a1.length === 768);
  check("vectors have unit length", Math.abs(Math.hypot(...a1) - 1) < 1e-3, `${Math.hypot(...a1)}`);
  check("same text → same vector, whether sent alone or in a batch", cos(a1, a2) > 0.9999, `${cos(a1, a2)}`);
  check("order is preserved in a batch", cos(a2, b) < 0.999);
  const q = (await embedTexts(["look up a user by id"], "query")).vectors[0];
  check("a query is closer to the user lookup than to billing code", cos(q, a1) > cos(q, b), `${cos(q, a1).toFixed(3)} vs ${cos(q, b).toFixed(3)}`);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "orynt-embed-"));
  let userId = null;
  try {
    for (const [p, text] of Object.entries(FILES)) {
      await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true });
      await fs.writeFile(path.join(root, p), text);
    }
    const [user] = await query(
      `INSERT INTO users (name, email, password_hash, email_verified_at) VALUES ('Embed Check', $1, 'x', now()) RETURNING id`,
      [`embed-check-${randomUUID()}@example.invalid`],
    );
    userId = user.id;
    const [repo] = await query(`INSERT INTO repositories (user_id, name, source_type) VALUES ($1, 'embed-check', 'zip') RETURNING id`, [userId]);
    const repositoryId = repo.id;
    const resync = async () => {
      await syncInventory(repositoryId, await scanRepository(root, 1000));
      await runIntelligence({ repositoryId, root });
    };
    const rowsFor = (model) => query(`SELECT count(*)::int AS n FROM chunk_embeddings WHERE repository_id = $1 AND model = $2`, [repositoryId, model]);

    console.log("No embeddings yet");
    await resync();
    const empty = await searchVector({ repositoryId, q: "user" }).then(() => null, (e) => e);
    check("searching before embedding fails with 409 NOT_EMBEDDED", empty?.status === 409 && empty.code === "NOT_EMBEDDED", `${empty?.status} ${empty?.code}`);

    console.log("Embedding a repository");
    const [{ distinct }] = await query(`SELECT count(DISTINCT content_hash)::int AS distinct FROM code_chunks WHERE repository_id = $1`, [repositoryId]);
    const r1 = await embedRepository({ repositoryId });
    check(`every distinct chunk is embedded (${distinct})`, r1.embedded === distinct && r1.reused === 0 && r1.total === distinct, JSON.stringify(r1));
    check("stored rows equal distinct chunks", (await rowsFor(r1.model))[0].n === distinct);
    const [dims] = await query(`SELECT min(vector_dims(embedding))::int AS lo, max(vector_dims(embedding))::int AS hi FROM chunk_embeddings WHERE repository_id = $1`, [repositoryId]);
    check("stored vectors have 768 dimensions in pgvector", dims.lo === 768 && dims.hi === 768, JSON.stringify(dims));

    const r2 = await embedRepository({ repositoryId });
    check("running again embeds nothing and reuses everything", r2.embedded === 0 && r2.reused === distinct, JSON.stringify(r2));

    console.log("Semantic search");
    const s = await searchVector({ repositoryId, q: "look up a user by id", limit: 5 });
    check("top result is the user-lookup code", ["src/auth.js", "app/users.py"].includes(s.results[0]?.path), s.results.map((r) => r.path).join());
    check("results are sorted by score, highest first", s.results.every((r, i) => i === 0 || s.results[i - 1].score >= r.score));
    check("scores are cosine similarities in [-1, 1]", s.results.every((r) => r.score >= -1 && r.score <= 1));
    check("billing code ranks below user code", s.results.findIndex((r) => r.path === "src/billing.js") > s.results.findIndex((r) => r.path === "src/auth.js"));
    const top = s.results[0];
    check("reference is path:start-end with matching lines inside it", top.reference === `${top.path}:${top.startLine}-${top.endLine}` && top.matches.every((m) => m.line >= top.startLine && m.line <= top.endLine));
    check("language filter", (await searchVector({ repositoryId, q: "user", language: "Python" })).results.every((r) => r.path === "app/users.py"));
    check("path filter", (await searchVector({ repositoryId, q: "user", path: "src/" })).results.every((r) => r.path.startsWith("src/")));
    check("limit is respected", (await searchVector({ repositoryId, q: "user", limit: 1 })).results.length === 1);
    const odd = await searchVector({ repositoryId, q: "'; DROP TABLE users; --" });
    const [{ n: users }] = await query(`SELECT count(*)::int AS n FROM users`);
    check("injection-style and punctuation queries are harmless", Array.isArray(odd.results) && users >= 1);

    console.log("Incremental: only changed content is embedded");
    await fs.writeFile(path.join(root, "src/billing.js"), FILES["src/billing.js"] + "\nexport function refund(card) {\n  return gateway.refund(card);\n}\n");
    await resync();
    const r3 = await embedRepository({ repositoryId });
    check("one file changed → only its new chunks are embedded", r3.embedded >= 1 && r3.embedded < r3.total, JSON.stringify(r3));

    console.log("Cleanup of stale vectors");
    await fs.rm(path.join(root, "app/users.py"));
    await resync();
    await embedRepository({ repositoryId });
    const [orphans] = await query(
      `SELECT count(*)::int AS n FROM chunk_embeddings e WHERE e.repository_id = $1
       AND NOT EXISTS (SELECT 1 FROM code_chunks c WHERE c.repository_id = e.repository_id AND c.content_hash = e.content_hash)`,
      [repositoryId],
    );
    check("vectors of deleted code are removed", orphans.n === 0, `${orphans.n} left`);

    await query(
      `INSERT INTO chunk_embeddings (repository_id, model, content_hash, embedding) VALUES ($1, 'old-model@768', 'fake', array_fill(0.1::real, ARRAY[768])::vector)`,
      [repositoryId],
    );
    await embedRepository({ repositoryId });
    check("vectors from another model are removed", (await rowsFor("old-model@768"))[0].n === 0);

    console.log("Cascade");
    await query(`DELETE FROM users WHERE id = $1`, [userId]);
    userId = null;
    const [left] = await query(`SELECT count(*)::int AS n FROM chunk_embeddings WHERE repository_id = $1`, [repositoryId]);
    check("deleting the user removes every vector", left.n === 0, `${left.n} left`);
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