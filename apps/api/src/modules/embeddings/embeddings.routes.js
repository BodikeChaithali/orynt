import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { query } from "../../db/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { asyncHandler, HttpError } from "../../middleware/error.js";
import { ingestQueue } from "../../queue/queue.js";
import { embeddingInfo } from "./client.js";
import { searchVector } from "./vector-search.js";

const router = Router();
router.use(requireAuth);

// Every query calls the embedding provider (which may cost money), so limit it per user
const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  message: { error: "Too many searches. Slow down a little." },
});

async function ownedRepo(req) {
  const [repo] = await query(
    `SELECT id, status, embedding_model AS "embeddingModel", embedding_error AS "embeddingError"
     FROM repositories WHERE id = $1 AND user_id = $2`,
    [req.params.id, req.user.id],
  );
  if (!repo) throw new HttpError(404, "Repository not found");
  return repo;
}

// GET /api/repos/:id/embeddings → how much of the repository is embedded
router.get(
  "/:id/embeddings",
  asyncHandler(async (req, res) => {
    const repo = await ownedRepo(req);
    let provider = null;
    let providerError = null;
    try {
      provider = await embeddingInfo();
    } catch (err) {
      providerError = err.message;
    }
    const model = provider?.model ?? repo.embeddingModel ?? "";
    const [c] = await query(
      `SELECT count(DISTINCT c.content_hash)::int AS chunks,
              count(DISTINCT c.content_hash) FILTER (WHERE e.content_hash IS NOT NULL)::int AS embedded
       FROM code_chunks c
       LEFT JOIN chunk_embeddings e
         ON e.repository_id = c.repository_id AND e.content_hash = c.content_hash AND e.model = $2
       WHERE c.repository_id = $1`,
      [repo.id, model],
    );
    res.json({
      model: provider?.model ?? null,
      provider: provider?.provider ?? null,
      providerReady: Boolean(provider),
      providerError,
      chunks: c.chunks,
      embedded: c.embedded,
      pending: c.chunks - c.embedded,
      lastError: repo.embeddingError,
    });
  }),
);

// GET /api/repos/:id/semantic-search?q=&limit=&path=&language=&kind=
router.get(
  "/:id/semantic-search",
  searchLimiter,
  asyncHandler(async (req, res) => {
    const p = z
      .object({
        q: z.string().trim().min(1, "Enter something to search for").max(500),
        limit: z.coerce.number().int().min(1).max(50).default(10),
        path: z.string().max(500).optional(),
        language: z.string().max(30).optional(),
        kind: z.string().max(30).optional(),
      })
      .parse(req.query);
    const repo = await ownedRepo(req);

    const started = performance.now();
    const found = await searchVector({
      repositoryId: repo.id,
      q: p.q,
      limit: p.limit,
      path: p.path || null,
      language: p.language || null,
      kind: p.kind || null,
    });
    res.json({ query: p.q, model: found.model, tookMs: Math.round(performance.now() - started), results: found.results });
  }),
);

// POST /api/repos/:id/embed → (re)run semantic indexing in the background; resumes where it stopped
router.post(
  "/:id/embed",
  asyncHandler(async (req, res) => {
    await ownedRepo(req);
    try {
      await embeddingInfo({ fresh: true });
    } catch (err) {
      throw new HttpError(503, err.message);
    }
    const [row] = await query(
      `UPDATE repositories SET status = 'queued', progress = 0, error = NULL, updated_at = now()
       WHERE id = $1 AND user_id = $2 AND status = 'ready' RETURNING id`,
      [req.params.id, req.user.id],
    );
    if (!row) throw new HttpError(409, "Wait until the repository has finished processing.");
    await ingestQueue.add("ingest", { repositoryId: row.id, mode: "embed" });
    res.status(202).json({ ok: true });
  }),
);

export default router;