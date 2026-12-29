import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { query } from "../../db/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { asyncHandler, HttpError } from "../../middleware/error.js";
import { searchFullText } from "./fulltext.js";
import { searchHybrid } from "./hybrid.js";
import { splitTerms } from "./fulltext.js";

const router = Router();
router.use(requireAuth);

// Searching is cheap but not free: limit it per user
router.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.user.id,
    message: { error: "Too many searches. Slow down a little." },
  }),
);

// GET /api/repos/:id/search?q=&limit=&offset=&path=&language=&kind=
router.get(
  "/:id/search",
  asyncHandler(async (req, res) => {
    const p = z
      .object({
        q: z.string().trim().min(1, "Enter something to search for").max(200),
        limit: z.coerce.number().int().min(1).max(50).default(20),
        offset: z.coerce.number().int().min(0).max(1000).default(0),
        path: z.string().max(500).optional(),
        language: z.string().max(30).optional(),
        kind: z.string().max(30).optional(),
      })
      .parse(req.query);

    const [repo] = await query(`SELECT id FROM repositories WHERE id = $1 AND user_id = $2`, [req.params.id, req.user.id]);
    if (!repo) throw new HttpError(404, "Repository not found");

    const started = performance.now();
    const found = await searchFullText({
      repositoryId: repo.id,
      q: p.q,
      limit: p.limit,
      offset: p.offset,
      path: p.path || null,
      language: p.language || null,
      kind: p.kind || null,
    });
    if (found.terms.length === 0) throw new HttpError(400, "Enter at least one letter or number to search for");

    res.json({
      query: p.q,
      terms: found.terms,
      mode: found.mode, // "all" = every word matched, "any" = fallback: at least one word
      total: found.total,
      limit: p.limit,
      offset: p.offset,
      tookMs: Math.round(performance.now() - started),
      results: found.results,
    });
  }),
);

// GET /api/repos/:id/hybrid-search?q=&mode=&limit=&path=&language=&kind=
router.get(
  "/:id/hybrid-search",
  asyncHandler(async (req, res) => {
    const p = z
      .object({
        q: z.string().trim().min(1, "Enter something to search for").max(500),
        mode: z.enum(["hybrid", "keyword", "semantic"]).default("hybrid"),
        limit: z.coerce.number().int().min(1).max(50).default(10),
        path: z.string().max(500).optional(),
        language: z.string().max(30).optional(),
        kind: z.string().max(30).optional(),
      })
      .parse(req.query);
    if (splitTerms(p.q).length === 0) throw new HttpError(400, "Enter at least one letter or number to search for");

    const [repo] = await query(`SELECT id FROM repositories WHERE id = $1 AND user_id = $2`, [req.params.id, req.user.id]);
    if (!repo) throw new HttpError(404, "Repository not found");

    const started = performance.now();
    const found = await searchHybrid({
      repositoryId: repo.id,
      q: p.q,
      limit: p.limit,
      mode: p.mode,
      path: p.path || null,
      language: p.language || null,
      kind: p.kind || null,
    });
    res.json({ query: p.q, tookMs: Math.round(performance.now() - started), ...found });
  }),
);

export default router;