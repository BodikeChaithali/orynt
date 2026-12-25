import path from "node:path";

const posix = path.posix;
const JS_EXT = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".json"];
const JS_SWAP = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };

function resolveJs(fromPath, source, files) {
  if (!source.startsWith(".")) return null; // bare specifiers are npm packages
  const base = posix.normalize(posix.join(posix.dirname(fromPath), source));
  if (base.startsWith("..")) return null;

  const candidates = [base];
  const ext = posix.extname(base);
  if (JS_SWAP[ext]) {
    const stem = base.slice(0, -ext.length);
    for (const e of JS_SWAP[ext]) candidates.push(stem + e); // TypeScript writes "./x.js" for x.ts
  }
  for (const e of JS_EXT) candidates.push(base + e);
  for (const e of JS_EXT) candidates.push(posix.join(base, "index" + e));
  return candidates.find((c) => files.has(c)) ?? null;
}

const joinPath = (a, b) => (a ? `${a}/${b}` : b);

function resolvePython(fromPath, source, names, files) {
  const dots = source.length - source.replace(/^\.+/, "").length;
  const parts = source.slice(dots).split(".").filter(Boolean);
  const here = posix.dirname(fromPath);

  const bases = [];
  if (dots) {
    let dir = here;
    for (let i = 1; i < dots; i++) dir = posix.dirname(dir);
    bases.push(dir === "." ? "" : dir);
  } else {
    bases.push("", "src", here === "." ? "" : here);
  }

  for (const base of bases) {
    const stem = [base, ...parts].filter(Boolean).join("/");
    const candidates = [];
    if (parts.length) {
      candidates.push(`${stem}.py`, `${stem}/__init__.py`);
    } else {
      for (const n of names) {
        if (n === "*") continue;
        candidates.push(`${joinPath(stem, n)}.py`, `${joinPath(stem, n)}/__init__.py`);
      }
      candidates.push(stem ? `${stem}/__init__.py` : "__init__.py");
    }
    const hit = candidates.find((c) => files.has(c));
    if (hit) return hit;
  }
  return null;
}

/** Returns the repo file an import points to, or null (external package or not found). */
export function resolveImport({ fromPath, source, names = [], files }) {
  if (/\.pyi?$/.test(fromPath)) return resolvePython(fromPath, source, names, files);
  if (/\.[mc]?[jt]sx?$/.test(fromPath)) return resolveJs(fromPath, source, files);
  return null;
}