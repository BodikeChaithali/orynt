import { query } from "../../db/pool.js";

const MAX_TERMS = 12;

/**
 * Turns user input into lowercase search words, splitting identifiers the same way the
 * database does: "getUserById" and "get_user_by_id" both become get, user, by, id.
 * Only [a-z0-9] survives, so the result is always safe to put in a tsquery.
 */
export function splitTerms(q) {
  const spaced = String(q)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  const words = (spaced.match(/[A-Za-z0-9]+/g) ?? []).map((w) => w.toLowerCase());
  return [...new Set(words)].slice(0, MAX_TERMS);
}

/** The lines of a chunk that contain the search words (best matches first), with absolute line numbers. */
export function matchingLines(content, startLine, terms, max = 3) {
  const lines = content.split("\n");
  const scored = [];
  lines.forEach((text, i) => {
    const lower = text.toLowerCase();
    const score = terms.reduce((n, t) => n + (lower.includes(t) ? 1 : 0), 0);
    if (score > 0) scored.push({ score, i, text });
  });
  let picked = scored.sort((a, b) => b.score - a.score || a.i - b.i).slice(0, max);
  if (!picked.length) {
    // the match was in the title only: show the first real line of the chunk
    const i = lines.findIndex((l) => l.trim() !== "");
    if (i >= 0) picked = [{ i, text: lines[i] }];
  }
  return picked
    .sort((a, b) => a.i - b.i)
    .map((m) => ({ line: startLine + m.i, text: m.text.trim().slice(0, 200) }));
}

const SEARCH_SQL = `
  WITH q AS (SELECT to_tsquery('simple', $2) AS tsq)
  SELECT c.id, c.title, c.kind, c.symbol_id AS "symbolId",
         c.start_line AS "startLine", c.end_line AS "endLine", c.content,
         f.path, f.language,
         ts_rank_cd(c.tsv, q.tsq, 1) AS rank,
         count(*) OVER ()::int AS total
  FROM code_chunks c
  JOIN repository_files f ON f.id = c.file_id
  CROSS JOIN q
  WHERE c.repository_id = $1
    AND c.tsv @@ q.tsq
    AND ($3::text IS NULL OR starts_with(f.path, $3))
    AND ($4::text IS NULL OR f.language = $4)
    AND ($5::text IS NULL OR c.kind = $5)
  ORDER BY rank DESC, f.path, c.chunk_index
  LIMIT $6 OFFSET $7`;

/**
 * Full-text search over a repository's chunks.
 * Tries "all words" first; if nothing matches and there are several words, retries with "any word".
 * Ownership is NOT checked here: the caller (route) must verify the repository belongs to the user.
 */
export async function searchFullText({ repositoryId, q, limit = 20, offset = 0, path = null, language = null, kind = null }) {
  const terms = splitTerms(q);
  if (!terms.length) return { terms, mode: "all", total: 0, results: [] };

  const run = (tsq) => query(SEARCH_SQL, [repositoryId, tsq, path, language, kind, limit, offset]);

  let mode = "all";
  let rows = await run(terms.join(" & "));
  if (rows.length === 0 && offset === 0 && terms.length > 1) {
    mode = "any";
    rows = await run(terms.join(" | "));
  }

  return {
    terms,
    mode,
    total: rows[0]?.total ?? 0,
    results: rows.map((r) => ({
      id: r.id,
      title: r.title,
      kind: r.kind,
      symbolId: r.symbolId,
      path: r.path,
      language: r.language,
      startLine: r.startLine,
      endLine: r.endLine,
      reference: `${r.path}:${r.startLine}-${r.endLine}`,
      rank: Math.round(r.rank * 10000) / 10000,
      matches: matchingLines(r.content, r.startLine, terms),
    })),
  };
}