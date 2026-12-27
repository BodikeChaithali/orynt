import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pool, query } from "../../db/pool.js";
import { syncInventory } from "../intelligence/inventory.js";
import { runIntelligence } from "../intelligence/pipeline.js";
import { scanRepository } from "../repos/ingestion/walker.js";
import { matchingLines, searchFullText, splitTerms } from "./fulltext.js";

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
  console.log("Identifier splitting (pure functions)");
  check("getUserById → get, user, by, id", splitTerms("getUserById").join() === "get,user,by,id", splitTerms("getUserById").join());
  check("get_user_by_id → same words", splitTerms("get_user_by_id").join() === "get,user,by,id");
  check("HTTPServer → http, server", splitTerms("HTTPServer").join() === "http,server", splitTerms("HTTPServer").join());
  check("duplicates removed, lowercase", splitTerms("User user USER").join() === "user");
  check("punctuation only → no words", splitTerms("!!! ???").length === 0);
  check("capped at 12 words", splitTerms(Array.from({ length: 30 }, (_, i) => `w${i}`).join(" ")).length === 12);
  const ml = matchingLines("a\nreturn user\nb\nuser and card", 10, ["user", "card"]);
  check("matchingLines: best line first by score, absolute numbers, sorted", ml.map((m) => m.line).join() === "11,13", JSON.stringify(ml));

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "orynt-search-"));
  let userId = null;
  try {
    for (const [p, text] of Object.entries(FILES)) {
      await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true });
      await fs.writeFile(path.join(root, p), text);
    }
    const [user] = await query(
      `INSERT INTO users (name, email, password_hash, email_verified_at) VALUES ('Search Check', $1, 'x', now()) RETURNING id`,
      [`search-check-${randomUUID()}@example.invalid`],
    );
    userId = user.id;
    const [repo] = await query(`INSERT INTO repositories (user_id, name, source_type) VALUES ($1, 'search-check', 'zip') RETURNING id`, [userId]);
    const repositoryId = repo.id;
    await syncInventory(repositoryId, await scanRepository(root, 1000));
    await runIntelligence({ repositoryId, root });
    const search = (q, extra = {}) => searchFullText({ repositoryId, q, ...extra });

    console.log("Database functions");
    const [fn] = await query(`SELECT code_split('getUserById') AS a, code_split('HTTPServer') AS b, code_search_text('fooBar') AS c`);
    check("code_split splits camelCase and acronyms", fn.a === "get User By Id" && fn.b === "HTTP Server", JSON.stringify(fn));
    check("code_search_text keeps the original and adds the parts", fn.c === "fooBar foo Bar", fn.c);

    console.log("Finding code");
    const camel = await search("getUserById");
    const paths = camel.results.map((r) => r.path);
    check("camelCase query finds the JavaScript function", paths.includes("src/auth.js"), paths.join());
    check("…and the snake_case Python function (cross-convention)", paths.includes("app/users.py"), paths.join());
    check("…and does not return unrelated billing code", !paths.includes("src/billing.js"));
    check("plain word 'user' finds code that only has getUserById", (await search("user")).results.some((r) => r.path === "src/auth.js"));
    const hash = await search("hashPassword");
    check("a name in the same chunk as another function is found", hash.results.some((r) => r.path === "src/auth.js") && !hash.results.some((r) => r.path === "src/billing.js"));
    check("search is case-insensitive", (await search("GETUSERBYID")).results.some((r) => r.path === "src/auth.js"));

    console.log("Ranking");
    const charge = await search("chargeCard");
    check("a function named chargeCard outranks a README that only mentions it", charge.results[0]?.path === "src/billing.js" && charge.results.length >= 2, charge.results.map((r) => r.path).join());
    check("results are sorted by rank, highest first", charge.results.every((r, i) => i === 0 || charge.results[i - 1].rank >= r.rank));

    console.log("Line references");
    const top = charge.results[0];
    const billing = (await fs.readFile(path.join(root, "src/billing.js"), "utf8")).split("\n");
    check("reference is path:start-end", top.reference === `src/billing.js:${top.startLine}-${top.endLine}`, top.reference);
    check("matches have real line numbers inside the chunk", top.matches.length > 0 && top.matches.every((m) => m.line >= top.startLine && m.line <= top.endLine));
    check("each matched line's text equals the real file line", top.matches.every((m) => billing[m.line - 1].trim() === m.text), JSON.stringify(top.matches));

    console.log("Filters, modes and paging");
    check("language filter", (await search("user", { language: "Python" })).results.every((r) => r.path === "app/users.py"));
    check("path prefix filter", (await search("user", { path: "src/" })).results.every((r) => r.path.startsWith("src/")));
    const docs = await search("charge", { kind: "doc" });
    check("kind filter (Markdown chunks are 'doc')", docs.results.length === 1 && docs.results[0].path === "README.md", JSON.stringify(docs.results.map((r) => r.path)));
    const anyMode = await search("charge nonexistentword");
    check("no chunk has both words → falls back to 'any' mode", anyMode.mode === "any" && anyMode.results.length > 0, anyMode.mode);
    check("normal queries use 'all' mode", (await search("charge card")).mode === "all");
    const none = await search("zzzqqqxxx");
    check("no match → empty result, total 0", none.total === 0 && none.results.length === 0);
    const p1 = await search("user", { limit: 1, offset: 0 });
    const p2 = await search("user", { limit: 1, offset: 1 });
    check("pagination: total ≥ 2 and pages differ", p1.total >= 2 && p1.results.length === 1 && p2.results.length === 1 && p1.results[0].id !== p2.results[0].id, `total=${p1.total}`);

    console.log("Safety");
    const empty = await search("!!! ???");
    check("punctuation-only query returns nothing and does not crash", empty.results.length === 0 && empty.terms.length === 0);
    const evil = await search("'; DROP TABLE users; --");
    const [{ n }] = await query(`SELECT count(*)::int AS n FROM users`);
    check("SQL-injection style input is harmless", Array.isArray(evil.results) && n >= 1);
    const other = await query(`INSERT INTO users (name, email, password_hash, email_verified_at) VALUES ('Other', $1, 'x', now()) RETURNING id`, [`other-${randomUUID()}@example.invalid`]);
    const [otherRepo] = await query(`INSERT INTO repositories (user_id, name, source_type) VALUES ($1, 'empty', 'zip') RETURNING id`, [other[0].id]);
    check("a different repository never sees these results", (await searchFullText({ repositoryId: otherRepo.id, q: "getUserById" })).results.length === 0);
    await query(`DELETE FROM users WHERE id = $1`, [other[0].id]);

    console.log("Index");
    const client = await pool.connect();
    let plan = "";
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL enable_seqscan = off");
      const { rows } = await client.query(`EXPLAIN SELECT id FROM code_chunks WHERE tsv @@ to_tsquery('simple', 'user')`);
      plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
    check("the GIN index (idx_chunks_tsv) can serve the query", plan.includes("idx_chunks_tsv"), plan);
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