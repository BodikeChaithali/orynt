import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { query } from "../../db/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { asyncHandler, HttpError } from "../../middleware/error.js";
import { fileCycles, fileGraph, fileNeighbors, impactFile, impactSymbol, symbolGraph } from "./graph.js";

const router = Router();
router.use(requireAuth);
router.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.user.id,
    message: { error: "Too many requests. Slow down a little." },
  }),
);

async function ownedRepo(req) {
  const [repo] = await query(`SELECT id FROM repositories WHERE id = $1 AND user_id = $2`, [req.params.id, req.user.id]);
  if (!repo) throw new HttpError(404, "Repository not found");
  return repo;
}

const pathField = z.string().min(1).max(1000);
const exactlyOne = (v) => Boolean(v.path) !== Boolean(v.symbol);
const oneMessage = { message: "Provide either path or symbol, not both" };

// GET /api/repos/:id/graph/files?limit=&path=&isolated=
router.get(
  "/:id/graph/files",
  asyncHandler(async (req, res) => {
    const p = z
      .object({
        limit: z.coerce.number().int().min(1).max(500).default(120),
        path: z.string().max(500).optional(), // folder prefix, e.g. "src/"
        isolated: z.enum(["true", "false"]).default("false"),
      })
      .parse(req.query);
    const repo = await ownedRepo(req);
    res.json(await fileGraph({ repositoryId: repo.id, limit: p.limit, prefix: p.path ?? "", includeIsolated: p.isolated === "true" }));
  }),
);

// GET /api/repos/:id/graph/symbols?path=|symbol=&depth=&limit=
router.get(
  "/:id/graph/symbols",
  asyncHandler(async (req, res) => {
    const p = z
      .object({
        path: pathField.optional(),
        symbol: z.uuid().optional(),
        depth: z.coerce.number().int().min(1).max(3).default(1),
        limit: z.coerce.number().int().min(1).max(400).default(150),
      })
      .refine(exactlyOne, oneMessage)
      .parse(req.query);
    const repo = await ownedRepo(req);
    res.json(await symbolGraph({ repositoryId: repo.id, path: p.path ?? null, symbolId: p.symbol ?? null, depth: p.depth, limit: p.limit }));
  }),
);

// GET /api/repos/:id/graph/neighbors?path=
router.get(
  "/:id/graph/neighbors",
  asyncHandler(async (req, res) => {
    const p = z.object({ path: pathField }).parse(req.query);
    const repo = await ownedRepo(req);
    res.json(await fileNeighbors({ repositoryId: repo.id, path: p.path }));
  }),
);

// GET /api/repos/:id/graph/impact?path=|symbol=&depth=&limit=
router.get(
  "/:id/graph/impact",
  asyncHandler(async (req, res) => {
    const p = z
      .object({
        path: pathField.optional(),
        symbol: z.uuid().optional(),
        depth: z.coerce.number().int().min(1).max(6).default(3),
        limit: z.coerce.number().int().min(1).max(1000).default(300),
      })
      .refine(exactlyOne, oneMessage)
      .parse(req.query);
    const repo = await ownedRepo(req);
    res.json(
      p.path
        ? await impactFile({ repositoryId: repo.id, path: p.path, depth: p.depth, limit: p.limit })
        : await impactSymbol({ repositoryId: repo.id, symbolId: p.symbol, depth: p.depth, limit: p.limit }),
    );
  }),
);

// GET /api/repos/:id/graph/cycles
router.get(
  "/:id/graph/cycles",
  asyncHandler(async (req, res) => {
    const repo = await ownedRepo(req);
    res.json(await fileCycles({ repositoryId: repo.id }));
  }),
);

export default router;