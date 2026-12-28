import { pool } from "../../db/pool.js";
import { embedTexts, embeddingInfo } from "./client.js";

const BATCH = 64;
const MAX_INPUT_CHARS = 6000; // stays inside the embedding model's token limit

/** What the model reads for a chunk: the path and name give context the code alone lacks. */
export function embeddingInput({ path, title, content }) {
  return `File: ${path}\nSymbol: ${title}\n\n${content}`.slice(0, MAX_INPUT_CHARS);
}

// Chunks (one row per distinct content) that have no vector for this model yet
const MISSING_FROM = `
  FROM code_chunks c
  JOIN repository_files f ON f.id = c.file_id
  LEFT JOIN chunk_embeddings e
    ON e.repository_id = c.repository_id AND e.model = $2 AND e.content_hash = c.content_hash
  WHERE c.repository_id = $1 AND e.content_hash IS NULL`;

/**
 * Embeds every chunk of a repository that has no vector yet for the current model.
 * Progress is saved batch by batch, so an interrupted run resumes where it stopped.
 * Throws if the AI service or provider fails.
 */
export async function embedRepository({ repositoryId, onProgress }) {
  const { model } = await embeddingInfo({ fresh: true });

  const { rows: [{ total }] } = await pool.query(
    `SELECT count(DISTINCT content_hash)::int AS total FROM code_chunks WHERE repository_id = $1`,
    [repositoryId],
  );
  const { rows: [{ missing }] } = await pool.query(`SELECT count(DISTINCT c.content_hash)::int AS missing ${MISSING_FROM}`, [repositoryId, model]);

  let embedded = 0;
  const maxLoops = Math.ceil(missing / BATCH) + 3; // guard against any chance of looping forever
  for (let loop = 0; embedded < missing && loop < maxLoops; loop++) {
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (c.content_hash) c.content_hash, c.title, c.content, f.path ${MISSING_FROM}
       ORDER BY c.content_hash, f.path, c.chunk_index LIMIT $3`,
      [repositoryId, model, BATCH],
    );
    if (!rows.length) break;

    const result = await embedTexts(rows.map(embeddingInput), "document");
    if (result.model !== model) throw new Error("The embedding model changed while indexing. Run it again.");

    await pool.query(
      `INSERT INTO chunk_embeddings (repository_id, model, content_hash, embedding)
       SELECT $1::uuid, $2, t.content_hash, t.embedding::vector
       FROM jsonb_to_recordset($3::jsonb) AS t(content_hash text, embedding text)
       ON CONFLICT DO NOTHING`,
      [repositoryId, model, JSON.stringify(rows.map((r, i) => ({ content_hash: r.content_hash, embedding: JSON.stringify(result.vectors[i]) })))],
    );
    embedded += rows.length;
    await onProgress?.(embedded, missing);
  }

  // Remove vectors of other models, and vectors of content that no longer exists
  await pool.query(
    `DELETE FROM chunk_embeddings e
     WHERE e.repository_id = $1 AND (e.model <> $2 OR NOT EXISTS (
       SELECT 1 FROM code_chunks c WHERE c.repository_id = e.repository_id AND c.content_hash = e.content_hash))`,
    [repositoryId, model],
  );

  return { model, embedded, reused: total - missing, total };
}

/**
 * The version the worker uses: never throws. A failure is returned as `error`, so an
 * embedding problem can't fail an import (keyword search still works without vectors).
 */
export async function runEmbeddingStage({ repositoryId, onProgress }) {
  try {
    const r = await embedRepository({ repositoryId, onProgress });
    return { count: r.total, model: r.model, error: null };
  } catch (err) {
    const error = String(err.message ?? err).slice(0, 300);
    console.error(`⚠ embeddings incomplete for ${repositoryId}: ${error}`);
    const { rows: [s] } = await pool.query(
      `SELECT count(*)::int AS count, max(model) AS model FROM chunk_embeddings WHERE repository_id = $1`,
      [repositoryId],
    );
    return { count: s.count, model: s.model, error };
  }
}