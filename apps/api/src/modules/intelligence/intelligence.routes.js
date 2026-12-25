import fs from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import { repoPath } from "../../config/storage.js";
import { query } from "../../db/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { asyncHandler, HttpError } from "../../middleware/error.js";
import { ingestQueue } from "../../queue/queue.js";

const router = Router();
router.use(requireAuth);

async function ownedRepo(req) {
  const [repo] = await query(`SELECT id, status FROM repositories WHERE id = $1 AND user_id = $2`, [
    req.params.id,
    req.user.id,
  ]);
  if (!repo) throw new HttpError(404, "Repository not found");
  return repo;
}

// GET /api/repos/:id/intel → summary of what was extracted
router.get(
  "/:id/intel",
  asyncHandler(async (req, res) => {
    await ownedRepo(req);
    const id = req.params.id;
    const [symbolKinds, chunkKinds, packages, errors, files] = await Promise.all([
      query(`SELECT kind, count(*)::int AS count FROM code_symbols WHERE repository_id = $1 GROUP BY kind ORDER BY count DESC`, [id]),
      query(`SELECT kind, count(*)::int AS count FROM code_chunks WHERE repository_id = $1 GROUP BY kind ORDER BY count DESC`, [id]),
      query(
        `SELECT source, count(*)::int AS uses FROM code_imports
         WHERE repository_id = $1 AND resolved_path IS NULL AND NOT is_relative
         GROUP BY source ORDER BY uses DESC, source LIMIT 20`,
        [id],
      ),
      query(
        `SELECT parse_error AS message, count(*)::int AS files FROM repository_files
         WHERE repository_id = $1 AND parse_error IS NOT NULL
         GROUP BY parse_error ORDER BY files DESC LIMIT 5`,
        [id],
      ),
      query(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE parsed_hash IS NOT NULL)::int AS analyzed
         FROM repository_files WHERE repository_id = $1`,
        [id],
      ),
    ]);
    res.json({ symbolKinds, chunkKinds, packages, errors, files: files[0] });
  }),
);

// GET /api/repos/:id/symbols?q=&kind=&path=&limit=
router.get(
  "/:id/symbols",
  asyncHandler(async (req, res) => {
    const { q, kind, path: filePath, limit } = z
      .object({
        q: z.string().max(100).optional(),
        kind: z.string().max(30).optional(),
        path: z.string().max(1000).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(200),
      })
      .parse(req.query);
    await ownedRepo(req);

    const symbols = await query(
      `SELECT s.id, s.name, s.qualified_name AS "qualifiedName", s.kind, s.signature, s.doc,
              s.is_exported AS "isExported", s.is_async AS "isAsync",
              s.start_line AS "startLine", s.end_line AS "endLine", f.path, f.language
       FROM code_symbols s JOIN repository_files f ON f.id = s.file_id
       WHERE s.repository_id = $1
         AND ($2::text IS NULL OR strpos(lower(s.qualified_name), lower($2)) > 0)
         AND ($3::text IS NULL OR s.kind = $3)
         AND ($4::text IS NULL OR f.path = $4)
       ORDER BY (lower(s.name) = lower($2::text)) DESC NULLS LAST, f.path, s.start_line
       LIMIT $5`,
      [req.params.id, q ?? null, kind ?? null, filePath ?? null, limit],
    );
    res.json({ symbols });
  }),
);

// GET /api/repos/:id/imports?path=&limit=
router.get(
  "/:id/imports",
  asyncHandler(async (req, res) => {
    const { path: filePath, limit } = z
      .object({ path: z.string().max(1000).optional(), limit: z.coerce.number().int().min(1).max(1000).default(300) })
      .parse(req.query);
    await ownedRepo(req);

    const imports = await query(
      `SELECT i.kind, i.source, i.names, i.is_relative AS "isRelative", i.resolved_path AS "resolvedPath",
              i.line, f.path
       FROM code_imports i JOIN repository_files f ON f.id = i.file_id
       WHERE i.repository_id = $1 AND ($2::text IS NULL OR f.path = $2)
       ORDER BY f.path, i.line LIMIT $3`,
      [req.params.id, filePath ?? null, limit],
    );
    res.json({ imports });
  }),
);

// GET /api/repos/:id/chunks?path=&limit=
router.get(
  "/:id/chunks",
  asyncHandler(async (req, res) => {
    const { path: filePath, limit } = z
      .object({ path: z.string().max(1000).optional(), limit: z.coerce.number().int().min(1).max(300).default(100) })
      .parse(req.query);
    await ownedRepo(req);

    const chunks = await query(
      `SELECT c.id, c.kind, c.title, c.start_line AS "startLine", c.end_line AS "endLine",
              c.char_count AS "charCount", c.token_estimate AS "tokenEstimate", c.content, f.path
       FROM code_chunks c JOIN repository_files f ON f.id = c.file_id
       WHERE c.repository_id = $1 AND ($2::text IS NULL OR f.path = $2)
       ORDER BY f.path, c.chunk_index LIMIT $3`,
      [req.params.id, filePath ?? null, limit],
    );
    res.json({ chunks });
  }),
);

// GET /api/repos/:id/code?path=&start=&end= → the real source lines (verifies stored line references)
router.get(
  "/:id/code",
  asyncHandler(async (req, res) => {
    const { path: filePath, start, end } = z
      .object({
        path: z.string().min(1).max(1000),
        start: z.coerce.number().int().min(1).default(1),
        end: z.coerce.number().int().min(1).optional(),
      })
      .parse(req.query);
    await ownedRepo(req);

    // Only paths in this repository's inventory can be read: no path traversal is possible
    const [file] = await query(`SELECT path, language FROM repository_files WHERE repository_id = $1 AND path = $2`, [
      req.params.id,
      filePath,
    ]);
    if (!file) throw new HttpError(404, "File not found in this repository");

    const root = path.resolve(repoPath(req.params.id));
    const full = path.resolve(root, file.path);
    if (!full.startsWith(root + path.sep)) throw new HttpError(400, "Invalid path");

    let text;
    try {
      text = await fs.readFile(full, "utf8");
    } catch {
      throw new HttpError(410, "The source files are no longer on disk. Re-sync or re-analyze this repository.");
    }

    const lines = text.replace(/^\uFEFF/, "").split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
    const total = lines.length;
    const from = Math.min(start, total);
    const to = Math.min(end ?? from + 199, total, from + 399);
    res.json({ path: file.path, language: file.language, startLine: from, endLine: to, totalLines: total, lines: lines.slice(from - 1, to) });
  }),
);

// POST /api/repos/:id/reanalyze → rebuild intelligence from the files already on disk
router.post(
  "/:id/reanalyze",
  asyncHandler(async (req, res) => {
    await ownedRepo(req);
    try {
      await fs.access(repoPath(req.params.id));
    } catch {
      throw new HttpError(409, "The source files are no longer on disk. Re-sync (GitHub) or upload the project again (ZIP).");
    }
    const [row] = await query(
      `UPDATE repositories SET status = 'queued', progress = 0, error = NULL, updated_at = now()
       WHERE id = $1 AND user_id = $2 AND status IN ('ready', 'failed') RETURNING id`,
      [req.params.id, req.user.id],
    );
    if (!row) throw new HttpError(409, "This repository is already being processed");
    await ingestQueue.add("ingest", { repositoryId: row.id, mode: "analyze", force: true });
    res.status(202).json({ ok: true });
  }),
);

export default router;