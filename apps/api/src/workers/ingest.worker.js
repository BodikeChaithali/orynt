import { Worker } from "bullmq";
import fs from "node:fs/promises";
import { env } from "../config/env.js";
import { repoPath } from "../config/storage.js";
import { pool } from "../db/pool.js";
import { cloneGithub } from "../modules/repos/ingestion/github.js";
import { scanRepository } from "../modules/repos/ingestion/walker.js";
import { extractZip } from "../modules/repos/ingestion/zip.js";
import { redisConnection } from "../queue/connection.js";
import { INGEST_QUEUE } from "../queue/queue.js";

async function setProgress(id, status, progress) {
  await pool.query(
    `UPDATE repositories SET status = $2, progress = $3, error = NULL, updated_at = now() WHERE id = $1`,
    [id, status, progress],
  );
}

async function processJob(job) {
  const id = job.data.repositoryId;
  const { rows } = await pool.query(`SELECT * FROM repositories WHERE id = $1`, [id]);
  const repo = rows[0];
  if (!repo) return; // deleted while queued

  const dest = repoPath(id);

  try {
    await fs.rm(dest, { recursive: true, force: true });
    await fs.mkdir(dest, { recursive: true });

    // ── Stage 1: get the source onto disk ──
    let commitSha = null;
    if (repo.source_type === "github") {
      await setProgress(id, "cloning", 10);
      commitSha = await cloneGithub(repo.source_url, repo.branch, dest);
    } else {
      await setProgress(id, "extracting", 10);
      await extractZip(repo.upload_path, dest, {
        maxEntries: env.MAX_REPO_FILES * 5,
        maxUnpackedBytes: env.MAX_UNPACKED_MB * 1024 * 1024,
      });
    }

    // ── Stage 2: scan and inventory files ──
    await setProgress(id, "scanning", 45);
    const files = await scanRepository(dest, env.MAX_REPO_FILES);
    if (files.length === 0) throw new Error("No readable source files were found in this repository");

    // ── Stage 3: persist inventory (transactional, re-index safe) ──
    await setProgress(id, "scanning", 75);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`DELETE FROM repository_files WHERE repository_id = $1`, [id]);

      for (let i = 0; i < files.length; i += 500) {
        const c = files.slice(i, i + 500);
        await client.query(
          `INSERT INTO repository_files (repository_id, path, language, size_bytes, line_count, content_hash)
           SELECT $1::uuid, * FROM unnest($2::text[], $3::text[], $4::int[], $5::int[], $6::text[])`,
          [
            id,
            c.map((f) => f.path),
            c.map((f) => f.language),
            c.map((f) => f.sizeBytes),
            c.map((f) => f.lineCount),
            c.map((f) => f.hash),
          ],
        );
      }

      const stats = {};
      let totalBytes = 0;
      for (const f of files) {
        stats[f.language] ??= { files: 0, lines: 0 };
        stats[f.language].files++;
        stats[f.language].lines += f.lineCount;
        totalBytes += f.sizeBytes;
      }

      await client.query(
        `UPDATE repositories
         SET status = 'ready', progress = 100, error = NULL, commit_sha = $2,
             file_count = $3, total_bytes = $4, language_stats = $5::jsonb, updated_at = now()
         WHERE id = $1`,
        [id, commitSha, files.length, totalBytes, JSON.stringify(stats)],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    await pool.query(
      `UPDATE repositories SET status = 'failed', error = $2, updated_at = now() WHERE id = $1`,
      [id, String(err.message ?? err).slice(0, 500)],
    );
    await fs.rm(dest, { recursive: true, force: true });
    throw err;
  } finally {
    if (repo.upload_path) await fs.rm(repo.upload_path, { force: true });
  }
}

const worker = new Worker(INGEST_QUEUE, processJob, {
  connection: redisConnection,
  concurrency: 2,
});

worker.on("completed", (job) => console.log(`✔ ingested ${job.data.repositoryId}`));
worker.on("failed", (job, err) => console.error(`✘ failed ${job?.data.repositoryId}: ${err.message}`));
console.log("👷 Ingest worker listening on queue:", INGEST_QUEUE);

const shutdown = async () => {
  await worker.close();
  await pool.end();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);