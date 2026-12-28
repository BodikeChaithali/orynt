import { query } from "../../db/pool.js";
import { HttpError } from "../../middleware/error.js";
import { matchingLines, splitTerms } from "../search/fulltext.js";
import { embedTexts, embeddingInfo } from "./client.js";

const SQL = `
  SELECT c.id, c.title, c.kind, c.symbol_id AS "symbolId",
         c.start_line AS "startLine", c.end_line AS "endLine", c.content,
         f.path, f.language,
         1 - (e.embedding <=> $2::vector) AS score
  FROM code_chunks c
  JOIN repository_files f ON f.id = c.file_id
  JOIN chunk_embeddings e
    ON e.repository_id = c.repository_id AND e.content_hash = c.content_hash AND e.model = $3
  WHERE c.repository_id = $1
    AND ($4::text IS NULL OR starts_with(f.path, $4))
    AND ($5::text IS NULL OR f.language = $5)
    AND ($6::text IS NULL OR c.kind = $6)
  ORDER BY e.embedding <=> $2::vector
  LIMIT $7`;

/**
 * Semantic search: embeds the query and returns the nearest chunks by cosine similarity.
 * Exact (not approximate) search over this repository's vectors only.
 * Ownership is NOT checked here: the caller (route) must verify the repository belongs to the user.
 */
export async function searchVector({ repositoryId, q, limit = 20, path = null, language = null, kind = null }) {
  let info;
  try {
    info = await embeddingInfo();
  } catch (err) {
    throw new HttpError(503, `Semantic search is unavailable: ${err.message}`);
  }

  const [{ n }] = await query(`SELECT count(*)::int AS n FROM chunk_embeddings WHERE repository_id = $1 AND model = $2`, [repositoryId, info.model]);
  if (n === 0) {
    throw new HttpError(409, "This repository has no embeddings yet. Start semantic indexing first.", "NOT_EMBEDDED");
  }

  let embedded;
  try {
    embedded = await embedTexts([q], "query");
  } catch (err) {
    throw new HttpError(503, `Semantic search is unavailable: ${err.message}`);
  }
  if (embedded.model !== info.model) throw new HttpError(503, "The embedding model changed. Try again in a moment.");

  const rows = await query(SQL, [repositoryId, JSON.stringify(embedded.vectors[0]), info.model, path, language, kind, limit]);
  const terms = splitTerms(q);

  return {
    model: info.model,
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
      score: Math.round(r.score * 10000) / 10000,
      matches: matchingLines(r.content, r.startLine, terms),
    })),
  };
}