import { getParser, grammarFor } from "./languages.js";

const MAX_NODES = 200_000; // safety cap while walking an error-heavy tree
const MAX_ERRORS = 20;     // report the first few; a broken file can have thousands

// Newer versions expose these as methods, older ones as properties
const flag = (node, key) => (typeof node[key] === "function" ? node[key]() : Boolean(node[key]));

/**
 * Makes raw file text safe to parse and store:
 *  - strips the UTF-8 BOM
 *  - removes NUL bytes (PostgreSQL text columns reject them)
 *  - repairs lone surrogates (broken Unicode)
 */
export function cleanSource(source) {
  const s = String(source).replace(/^\uFEFF/, "").replaceAll("\u0000", "");
  return typeof s.toWellFormed === "function" ? s.toWellFormed() : s;
}

/** Splits into lines (1-based numbering is applied by callers) and drops Windows \r endings. */
export function splitLines(text) {
  return text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
}

/** Finds ERROR and MISSING nodes, visiting only the branches that contain an error. */
function collectErrors(root) {
  const errors = [];
  if (!flag(root, "hasError")) return errors;

  const stack = [root];
  let visited = 0;
  while (stack.length && errors.length < MAX_ERRORS && visited < MAX_NODES) {
    const node = stack.pop();
    visited++;

    if (node.type === "ERROR") {
      errors.push({ line: node.startPosition.row + 1, column: node.startPosition.column + 1, message: "Unexpected syntax" });
      continue;
    }
    if (flag(node, "isMissing")) {
      errors.push({ line: node.startPosition.row + 1, column: node.startPosition.column + 1, message: `Missing ${node.type}` });
      continue;
    }
    if (!flag(node, "hasError")) continue; // clean branch: skip it entirely

    const kids = node.children;
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return errors.sort((a, b) => a.line - b.line || a.column - b.column);
}

/**
 * Parses a file and hands the syntax tree to `fn`. The tree is ALWAYS freed afterwards
 * (WASM memory is not garbage collected), even if `fn` throws. Task 3's extractors use this.
 *
 * `fn` receives { root, lines, text, grammar } and must copy out everything it needs:
 * nodes are invalid once this function returns.
 */
export async function withTree({ path, source }, fn) {
  const grammar = grammarFor(path);
  if (!grammar) throw new Error(`No parser for ${path}`);

  const parser = await getParser(grammar);
  const text = cleanSource(source);

  let tree;
  try {
    tree = parser.parse(text);
  } catch (err) {
    parser.reset?.(); // a timed-out parse leaves state behind
    throw new Error(`Parser error: ${String(err.message ?? err).slice(0, 160)}`);
  }
  if (!tree) {
    parser.reset?.();
    throw new Error("Parsing timed out");
  }

  try {
    return await fn({ root: tree.rootNode, lines: splitLines(text), text, grammar });
  } finally {
    tree.delete();
  }
}

/**
 * Parses one file and reports what happened. Never throws.
 *   status "ok"      → parsed cleanly
 *   status "errors"  → parsed, but the file has syntax errors (results are still usable)
 *   status "failed"  → the parser could not process it (timeout, crash)
 *   status "skipped" → not a JavaScript, TypeScript or Python file
 */
export async function parseFile({ path, source }) {
  const grammar = grammarFor(path);
  if (!grammar) return { path, grammar: null, status: "skipped", errors: [], lineCount: 0, ms: 0 };

  const started = performance.now();
  try {
    const info = await withTree({ path, source }, ({ root, lines }) => {
      const hasErrors = flag(root, "hasError");
      return {
        rootType: root.type,
        lineCount: lines.length,
        topLevelNodes: root.namedChildren.length,
        errors: hasErrors ? collectErrors(root) : [],
        hasErrors,
      };
    });
    return { path, grammar, status: info.hasErrors ? "errors" : "ok", ...info, ms: performance.now() - started };
  } catch (err) {
    return { path, grammar, status: "failed", error: String(err.message ?? err), errors: [], lineCount: 0, ms: performance.now() - started };
  }
}