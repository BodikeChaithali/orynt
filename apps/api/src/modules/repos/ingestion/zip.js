import AdmZip from "adm-zip";
import fs from "node:fs/promises";
import path from "node:path";
import { IGNORED_DIRS } from "./walker.js";

/** Safely extracts a ZIP into `dest`. Guards against zip-slip and zip bombs. */
export async function extractZip(zipPath, dest, limits) {
  const zip = new AdmZip(zipPath);
  const norm = (n) => n.replace(/\\/g, "/");

  const entries = zip.getEntries().filter((e) => {
    if (e.isDirectory) return false;
    const name = norm(e.entryName);
    if (name.startsWith("__MACOSX/")) return false;
    // skip node_modules, .git, etc. inside the archive to save disk
    return !name.split("/").some((seg) => IGNORED_DIRS.has(seg));
  });

  if (entries.length === 0) throw new Error("The ZIP archive is empty or contains no usable files");
  if (entries.length > limits.maxEntries) throw new Error(`Archive has too many files (limit ${limits.maxEntries})`);

  // If everything sits under one top-level folder (typical GitHub download), strip it.
  const names = entries.map((e) => norm(e.entryName));
  const first = names[0].split("/")[0];
  const strip = names.every((n) => n.includes("/") && n.split("/")[0] === first) ? first.length + 1 : 0;

  const root = path.resolve(dest);
  let written = 0;

  for (const entry of entries) {
    const rel = norm(entry.entryName).slice(strip);
    if (!rel) continue;

    const target = path.resolve(root, rel);
    // zip-slip protection: "../../etc/passwd" must never escape the destination
    if (!target.startsWith(root + path.sep)) throw new Error("Unsafe path detected in archive");

    const data = entry.getData();
    written += data.length;
    if (written > limits.maxUnpackedBytes) throw new Error("Archive is too large when unpacked");

    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, data);
  }
}