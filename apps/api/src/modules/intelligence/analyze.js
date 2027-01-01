import { buildChunks, lineChunks } from "./chunker.js";
import { extractJavaScript } from "./extract-javascript.js";
import { extractPython } from "./extract-python.js";
import { grammarFor } from "./languages.js";
import { cleanSource, splitLines, withTree } from "./parse.js";

/** Languages where line-based chunks would be noise (data files, unknown formats). */
export const NO_CHUNK_LANGUAGES = new Set(["Other", "JSON", "XML"]);

const flag = (node, key) => (typeof node[key] === "function" ? node[key]() : Boolean(node[key]));

/**
 * Analyzes one file: symbols + imports + relations (calls, extends) + chunks. Never throws.
 *   status "ok" / "errors"  → parsed (errors = syntax errors, results are best-effort)
 *   status "failed"         → the parser crashed; chunks fall back to line-based
 *   status "skipped"        → no grammar for this file; chunks are line-based (or none for data files)
 */
export async function analyzeFile({ path, language, source }) {
  const grammar = grammarFor(path);
  const out = { path, grammar, status: "skipped", error: null, symbols: [], imports: [], relations: [], chunks: [], lineCount: 0 };

  if (grammar) {
    try {
      const r = await withTree({ path, source }, ({ root, lines }) => {
        const found = grammar === "python" ? extractPython(root, lines) : extractJavaScript(root, lines);
        return {
          ...found,
          chunks: buildChunks({ lines, symbols: found.symbols }),
          hasErrors: flag(root, "hasError"),
          lineCount: lines.length,
        };
      });
      return {
        ...out,
        status: r.hasErrors ? "errors" : "ok",
        symbols: r.symbols,
        imports: r.imports,
        relations: r.relations,
        chunks: r.chunks,
        lineCount: r.lineCount,
      };
    } catch (err) {
      out.status = "failed";
      out.error = String(err.message ?? err).slice(0, 200);
    }
  }

  const lines = splitLines(cleanSource(source));
  out.lineCount = lines.length;
  if (grammar || !NO_CHUNK_LANGUAGES.has(language)) out.chunks = lineChunks(lines, language);
  return out;
}