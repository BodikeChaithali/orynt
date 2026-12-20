import fs from "node:fs";
import path from "node:path";
import { env } from "./env.js";

export const STORAGE_ROOT = path.resolve(env.STORAGE_DIR);
export const uploadsDir = path.join(STORAGE_ROOT, "uploads");
export const reposDir = path.join(STORAGE_ROOT, "repos");

fs.mkdirSync(uploadsDir, { recursive: true });
fs.mkdirSync(reposDir, { recursive: true });

/** Where a repository's source files live on disk. */
export const repoPath = (repositoryId) => path.join(reposDir, repositoryId);