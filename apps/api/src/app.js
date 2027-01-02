import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import { pool } from "./db/pool.js";
import { asyncHandler, errorHandler } from "./middleware/error.js";
import authRoutes from "./modules/auth/auth.routes.js";
import repoRoutes from "./modules/repos/repos.routes.js";
import { ingestQueue } from "./queue/queue.js";
import accountRoutes from "./modules/account/account.routes.js";
import searchRoutes from "./modules/search/search.routes.js";
import intelligenceRoutes from "./modules/intelligence/intelligence.routes.js";
import embeddingRoutes from "./modules/embeddings/embeddings.routes.js";
import graphRoutes from "./modules/graph/graph.routes.js";

export const app = express();

app.use(helmet());
app.use(cors({ origin: env.CLIENT_URL, credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));

// Health of every moving part, used by the dashboard's "System status" panel
app.get(
  "/api/health",
  asyncHandler(async (_req, res) => {
    const checks = { api: "up", postgres: "down", redis: "down", ai: "down" };
    try { await pool.query("SELECT 1"); checks.postgres = "up"; } catch {}
    try { await ingestQueue.getJobCounts(); checks.redis = "up"; } catch {}
    try {
      const r = await fetch(`${env.AI_SERVICE_URL}/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) checks.ai = "up";
    } catch {}
    const status = Object.values(checks).every((v) => v === "up") ? "ok" : "degraded";
    res.json({ status, checks });
  }),
);

app.use("/api/auth", authRoutes);
app.use("/api/account", accountRoutes);
app.use("/api/repos", repoRoutes);
app.use("/api/repos", intelligenceRoutes);
app.use("/api/repos", searchRoutes);
app.use("/api/repos", embeddingRoutes);
app.use("/api/repos", graphRoutes);

app.use((_req, res) => res.status(404).json({ error: "Not found" }));
app.use(errorHandler);