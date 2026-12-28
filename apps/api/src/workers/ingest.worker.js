import { Worker } from "bullmq";
import fs from "node:fs/promises";
import { env } from "../config/env.js";
import { repoPath } from "../config/storage.js";
import { pool } from "../db/pool.js";
import { syncInventory } from "../modules/intelligence/inventory.js";
import { runIntelligence } from "../modules/intelligence/pipeline.js";
import { cloneGithub } from "../modules/repos/ingestion/github.js";
import { scanRepository } from "../modules/repos/ingestion/walker.js";
import { extractZip } from "../modules/repos/ingestion/zip.js";
import { redisConnection } from "../queue/connection.js";
import { INGEST_QUEUE } from "../queue/queue.js";
import { runEmbeddingStage } from "../modules/embeddings/embed-repo.js";

async function setProgress(id, status, progress) {
  await pool.query(
    `UPDATE repositories SET status = $2, progress = $3, error = NULL, updated_at = now() WHERE id = $1`,
    [id, status, progress],
  );
}

async function processJob(job) {
  const id = job.data.repositoryId;
  const analyzeOnly = job.data.mode === "analyze"; // re-analyze what is already on disk
  const force = Boolean(job.data.force);

  const { rows } = await pool.query(`SELECT * FROM repositories WHERE id = $1`, [id]);
  const repo = rows[0];
  if (!repo) return; // deleted while queued
  // Embeddings only (the "Retry semantic indexing" path): chunks are already stored
  if (job.data.mode === "embed") {
    await setProgress(id, "indexing", 5);
    const emb = await runEmbeddingStage({
      repositoryId: id,
      onProgress: (done, total) => setProgress(id, "indexing", 5 + Math.round((done / Math.max(total, 1)) * 94)),
    });
    await pool.query(
      `UPDATE repositories SET status = 'ready', progress = 100, error = NULL,
         embedded_count = $2, embedding_model = $3, embedding_error = $4, updated_at = now() WHERE id = $1`,
      [id, emb.count, emb.model, emb.error],
    );
    return;
  }

  const dest = repoPath(id);

  try {
    // ── Stage 1: get the source onto disk (skipped when only re-analyzing) ──
    let commitSha = repo.commit_sha;
    if (analyzeOnly) {
      try {
        await fs.access(dest);
      } catch {
        throw new Error("The source files are no longer on disk. Re-sync (GitHub) or upload the project again (ZIP).");
      }
    } else {
      await fs.rm(dest, { recursive: true, force: true });
      await fs.mkdir(dest, { recursive: true });
      commitSha = null;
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
    }

    // ── Stage 2: scan and inventory files ──
    await setProgress(id, "scanning", 45);
    const files = await scanRepository(dest, env.MAX_REPO_FILES);
    if (files.length === 0) throw new Error("No readable source files were found in this repository");
    await setProgress(id, "scanning", 55);
    await syncInventory(id, files);

    // ── Stage 3: code intelligence (Tree-sitter) ──
    await setProgress(id, "parsing", 60);
    const totals = await runIntelligence({
      repositoryId: id,
      root: dest,
      force,
      onProgress: (done, total) => setProgress(id, "parsing", 60 + Math.round((done / total) * 28)),
    });
    // ── Stage 3b: embeddings (a failure here never fails the import) ──
    await setProgress(id, "indexing", 90);
    const emb = await runEmbeddingStage({
      repositoryId: id,
      onProgress: (done, total) => setProgress(id, "indexing", 90 + Math.round((done / Math.max(total, 1)) * 9)),
    });

    // ── Stage 4: finish ──
    const stats = {};
    let totalBytes = 0;
    for (const f of files) {
      stats[f.language] ??= { files: 0, lines: 0 };
      stats[f.language].files++;
      stats[f.language].lines += f.lineCount;
      totalBytes += f.sizeBytes;
    }
    await pool.query(
      `UPDATE repositories
       SET status = 'ready', progress = 100, error = NULL, commit_sha = $2,
           file_count = $3, total_bytes = $4, language_stats = $5::jsonb,
           symbol_count = $6, chunk_count = $7, import_count = $8,
           embedded_count = $9, embedding_model = $10, embedding_error = $11, updated_at = now()
       WHERE id = $1`,
      [id, commitSha, files.length, totalBytes, JSON.stringify(stats), totals.symbols, totals.chunks, totals.imports, emb.count, emb.model, emb.error],
    );
  } catch (err) {
    await pool.query(
      `UPDATE repositories SET status = 'failed', error = $2, updated_at = now() WHERE id = $1`,
      [id, String(err.message ?? err).slice(0, 500)],
    );
    if (!analyzeOnly) await fs.rm(dest, { recursive: true, force: true }); // never delete source on a re-analysis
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