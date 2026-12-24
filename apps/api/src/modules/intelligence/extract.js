import { extractJavaScript } from "./extract-javascript.js";
import { extractPython } from "./extract-python.js";
import { grammarFor } from "./languages.js";
import { withTree } from "./parse.js";

const flag = (node, key) => (typeof node[key] === "function" ? node[key]() : Boolean(node[key]));

/**
 * Extracts symbols and imports from one file. Never throws.
 *   status "ok"      → extracted from a clean parse
 *   status "errors"  → the file has syntax errors; results are best-effort
 *   status "failed"  → the parser crashed or timed out; no results
 *   status "skipped" → not a JavaScript, TypeScript or Python file
 *
 * Everything returned is plain data: no syntax-tree nodes escape.
 */
export async function extractFile({ path, source }) {
  const grammar = grammarFor(path);
  if (!grammar) return { path, grammar: null, status: "skipped", symbols: [], imports: [] };

  try {
    const result = await withTree({ path, source }, ({ root, lines }) => {
      const found = grammar === "python" ? extractPython(root, lines) : extractJavaScript(root, lines);
      return { ...found, hasErrors: flag(root, "hasError"), lineCount: lines.length };
    });
    return {
      path,
      grammar,
      status: result.hasErrors ? "errors" : "ok",
      symbols: result.symbols,
      imports: result.imports,
      lineCount: result.lineCount,
    };
  } catch (err) {
    return { path, grammar, status: "failed", error: String(err.message ?? err), symbols: [], imports: [] };
  }
}