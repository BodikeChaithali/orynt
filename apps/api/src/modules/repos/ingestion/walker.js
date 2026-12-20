import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export const IGNORED_DIRS = new Set([
  ".git", "node_modules", "dist", "build", "out", ".next", ".nuxt", "target",
  "vendor", "venv", ".venv", "__pycache__", ".idea", ".vscode", "coverage",
  ".gradle", ".cache", "bower_components", ".turbo",
]);

const IGNORED_FILES = new Set([
  "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock",
  "Cargo.lock", "composer.lock", ".DS_Store",
]);

const BINARY_EXT = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".svg", ".pdf",
  ".zip", ".gz", ".tar", ".7z", ".rar", ".jar", ".war", ".exe", ".dll", ".so",
  ".dylib", ".bin", ".class", ".o", ".a", ".woff", ".woff2", ".ttf", ".eot",
  ".mp3", ".mp4", ".mov", ".avi", ".wav", ".pyc", ".db", ".sqlite", ".map",
]);

const LANGUAGES = {
  ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript", ".jsx": "JavaScript",
  ".mjs": "JavaScript", ".cjs": "JavaScript", ".py": "Python", ".java": "Java",
  ".go": "Go", ".rs": "Rust", ".rb": "Ruby", ".php": "PHP", ".c": "C", ".h": "C",
  ".cpp": "C++", ".cc": "C++", ".hpp": "C++", ".cs": "C#", ".kt": "Kotlin",
  ".swift": "Swift", ".scala": "Scala", ".sh": "Shell", ".sql": "SQL",
  ".html": "HTML", ".css": "CSS", ".scss": "SCSS", ".vue": "Vue", ".svelte": "Svelte",
  ".json": "JSON", ".yaml": "YAML", ".yml": "YAML", ".toml": "TOML", ".md": "Markdown",
  ".xml": "XML", ".dart": "Dart", ".lua": "Lua", ".r": "R",
};

const MAX_FILE_BYTES = 1_000_000; // skip huge generated/data files

function detectLanguage(file) {
  const base = path.basename(file);
  if (base === "Dockerfile") return "Dockerfile";
  if (base === "Makefile") return "Makefile";
  return LANGUAGES[path.extname(file).toLowerCase()] ?? "Other";
}

function countLines(buf) {
  if (buf.length === 0) return 0;
  let n = 1;
  for (const byte of buf) if (byte === 10) n++;
  return n;
}

/** Recursively walks a repo directory and returns metadata for every text source file. */
export async function scanRepository(root, maxFiles) {
  const out = [];

  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (out.length >= maxFiles) return;
      if (entry.isSymbolicLink()) continue; // never follow symlinks (security)
      const full = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) await walk(full);
        continue;
      }
      if (!entry.isFile() || IGNORED_FILES.has(entry.name)) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (BINARY_EXT.has(ext) || entry.name.endsWith(".min.js")) continue;

      const stat = await fs.stat(full);
      if (stat.size > MAX_FILE_BYTES) continue;

      const buf = await fs.readFile(full);
      if (buf.subarray(0, 8000).includes(0)) continue; // null byte → binary

      out.push({
        path: path.relative(root, full).split(path.sep).join("/"),
        language: detectLanguage(entry.name),
        sizeBytes: stat.size,
        lineCount: countLines(buf),
        hash: createHash("sha256").update(buf).digest("hex"),
      });
    }
  }

  await walk(root);
  return out;
}