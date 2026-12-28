import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { env } from "../../config/env.js";
import { repoPath, uploadsDir } from "../../config/storage.js";
import { query } from "../../db/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { asyncHandler, HttpError } from "../../middleware/error.js";
import { ingestQueue } from "../../queue/queue.js";

const router = Router();
router.use(requireAuth);

// camelCase aliases so the frontend needs no mapping
const REPO_COLS = `
  id, name,
  source_type AS "sourceType", source_url AS "sourceUrl", branch,
  commit_sha AS "commitSha", status, progress, error,
  file_count AS "fileCount", total_bytes::float8 AS "totalBytes",
  language_stats AS "languageStats",
  symbol_count AS "symbolCount", chunk_count AS "chunkCount", import_count AS "importCount",
  embedded_count AS "embeddedCount", embedding_model AS "embeddingModel", embedding_error AS "embeddingError",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

const GITHUB_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;

const githubSchema = z.object({
  url: z
    .string()
    .trim()
    .regex(GITHUB_RE, "Enter a public GitHub URL like https://github.com/owner/repo"),
  branch: z
    .string()
    .trim()
    .max(100)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, "Invalid branch name")
    .optional(),
});

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadsDir,
    filename: (_req, _file, cb) => cb(null, `${randomUUID()}.zip`),
  }),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, /\.zip$/i.test(file.originalname)),
});

// GET /api/repos → list my repositories
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const repos = await query(
      `SELECT ${REPO_COLS} FROM repositories WHERE user_id = $1 ORDER BY created_at DESC`,
      [req.user.id],
    );
    res.json({ repos });
  }),
);

// POST /api/repos/github → import a public GitHub repo
router.post(
  "/github",
  asyncHandler(async (req, res) => {
    const { url, branch } = githubSchema.parse(req.body);
    const m = url.match(GITHUB_RE);
    const cloneUrl = `https://github.com/${m[1]}/${m[2]}.git`;

    const [repo] = await query(
      `INSERT INTO repositories (user_id, name, source_type, source_url, branch)
       VALUES ($1, $2, 'github', $3, $4) RETURNING ${REPO_COLS}`,
      [req.user.id, `${m[1]}/${m[2]}`, cloneUrl, branch ?? null],
    );
    await ingestQueue.add("ingest", { repositoryId: repo.id });
    res.status(202).json({ repo });
  }),
);

// POST /api/repos/zip → upload a ZIP (multipart field "archive")
router.post(
  "/zip",
  upload.single("archive"),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new HttpError(400, "Upload a .zip file in the 'archive' field");

    const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const name = (rawName || req.file.originalname.replace(/\.zip$/i, "")).slice(0, 100);

    const [repo] = await query(
      `INSERT INTO repositories (user_id, name, source_type, upload_path)
       VALUES ($1, $2, 'zip', $3) RETURNING ${REPO_COLS}`,
      [req.user.id, name, req.file.path],
    );
    await ingestQueue.add("ingest", { repositoryId: repo.id });
    res.status(202).json({ repo });
  }),
);

// GET /api/repos/:id → one repository (used for progress polling)
router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const [repo] = await query(
      `SELECT ${REPO_COLS} FROM repositories WHERE id = $1 AND user_id = $2`,
      [req.params.id, req.user.id],
    );
    if (!repo) throw new HttpError(404, "Repository not found");
    res.json({ repo });
  }),
);

// GET /api/repos/:id/files?q=&limit= → indexed files
router.get(
  "/:id/files",
  asyncHandler(async (req, res) => {
    const { q, limit } = z
      .object({ q: z.string().optional(), limit: z.coerce.number().min(1).max(5000).default(1000) })
      .parse(req.query);

    const [owned] = await query(`SELECT id FROM repositories WHERE id = $1 AND user_id = $2`, [
      req.params.id,
      req.user.id,
    ]);
    if (!owned) throw new HttpError(404, "Repository not found");

    const files = await query(
      `SELECT path, language, size_bytes AS "sizeBytes", line_count AS "lineCount"
       FROM repository_files
       WHERE repository_id = $1 AND ($2::text IS NULL OR strpos(lower(path), lower($2)) > 0)
       ORDER BY path LIMIT $3`,
      [req.params.id, q ?? null, limit],
    );
    res.json({ files });
  }),
);

// PATCH /api/repos/:id { name } → rename
router.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1, "Name can't be empty").max(100) }).parse(req.body);
    const [repo] = await query(
      `UPDATE repositories SET name = $3, updated_at = now()
       WHERE id = $1 AND user_id = $2 RETURNING ${REPO_COLS}`,
      [req.params.id, req.user.id, name],
    );
    if (!repo) throw new HttpError(404, "Repository not found");
    res.json({ repo });
  }),
);

// POST /api/repos/:id/reindex → pull the latest commits and rebuild (GitHub repos only)
router.post(
  "/:id/reindex",
  asyncHandler(async (req, res) => {
    const [repo] = await query(
      `UPDATE repositories SET status = 'queued', progress = 0, error = NULL, updated_at = now()
       WHERE id = $1 AND user_id = $2 AND source_type = 'github' AND status IN ('ready', 'failed')
       RETURNING ${REPO_COLS}`,
      [req.params.id, req.user.id],
    );
    if (!repo) throw new HttpError(409, "Only finished GitHub repositories can be re-synced");
    await ingestQueue.add("ingest", { repositoryId: repo.id });
    res.status(202).json({ repo });
  }),
);

// DELETE /api/repos/:id
router.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const [repo] = await query(
      `DELETE FROM repositories WHERE id = $1 AND user_id = $2 RETURNING id, upload_path`,
      [req.params.id, req.user.id],
    );
    if (!repo) throw new HttpError(404, "Repository not found");

    await fs.rm(repoPath(repo.id), { recursive: true, force: true });
    if (repo.upload_path) await fs.rm(repo.upload_path, { force: true });
    res.status(204).end();
  }),
);

export default router;