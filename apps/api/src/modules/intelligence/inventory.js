import { pool } from "../../db/pool.js";

/**
 * Upserts the file inventory and removes files that no longer exist.
 * IDs of unchanged files stay stable, so their symbols and chunks survive a re-sync.
 * Deleting a file row cascades to its symbols, imports and chunks.
 */
export async function syncInventory(repositoryId, files) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (let i = 0; i < files.length; i += 500) {
      const c = files.slice(i, i + 500);
      await client.query(
        `INSERT INTO repository_files (repository_id, path, language, size_bytes, line_count, content_hash)
         SELECT $1::uuid, * FROM unnest($2::text[], $3::text[], $4::int[], $5::int[], $6::text[])
         ON CONFLICT (repository_id, path) DO UPDATE
           SET language = EXCLUDED.language, size_bytes = EXCLUDED.size_bytes,
               line_count = EXCLUDED.line_count, content_hash = EXCLUDED.content_hash`,
        [
          repositoryId,
          c.map((f) => f.path),
          c.map((f) => f.language),
          c.map((f) => f.sizeBytes),
          c.map((f) => f.lineCount),
          c.map((f) => f.hash),
        ],
      );
    }
    await client.query(`DELETE FROM repository_files WHERE repository_id = $1 AND NOT (path = ANY($2::text[]))`, [
      repositoryId,
      files.map((f) => f.path),
    ]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}