import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as TS from "web-tree-sitter";

// web-tree-sitter exposes its classes in different shapes across versions; support both
const Parser = TS.Parser ?? TS.default?.Parser ?? TS.default;

/** Language is attached to Parser only AFTER init() in 0.24.x, so it must be looked up lazily. */
const getLanguageClass = () => TS.Language ?? Parser?.Language ?? TS.default?.Language;

/** Grammar name → the prebuilt .wasm file that contains it. */
const WASM = {
  javascript: "tree-sitter-javascript.wasm",
  typescript: "tree-sitter-typescript.wasm",
  tsx: "tree-sitter-tsx.wasm", // TypeScript and JSX conflict, so TSX has its own grammar
  python: "tree-sitter-python.wasm",
};

export const GRAMMARS = Object.keys(WASM);

/** File extension → grammar. JSX is part of the JavaScript grammar. */
const EXT = {
  ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
  ".ts": "typescript", ".mts": "typescript", ".cts": "typescript",
  ".tsx": "tsx",
  ".py": "python", ".pyi": "python",
};

export const SUPPORTED_EXTENSIONS = Object.keys(EXT);

/** The grammar for a file path, or null when Orynt has no parser for it. */
export function grammarFor(filePath) {
  const m = /\.[^./\\]+$/.exec(String(filePath).toLowerCase());
  return m ? EXT[m[0]] ?? null : null;
}

/** Finds node_modules/tree-sitter-wasms/out, even when npm hoists it to the monorepo root. */
function wasmDir() {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 12; i++) {
    const candidate = path.join(dir, "node_modules", "tree-sitter-wasms", "out");
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("tree-sitter-wasms is not installed (run: npm i tree-sitter-wasms@0.1.12 -w apps/api)");
}

let initPromise = null;
const parsers = new Map();

/** One parser per grammar, created the first time it is needed and reused for every file. */
export function getParser(grammar) {
  if (!WASM[grammar]) return Promise.reject(new Error(`No grammar named "${grammar}"`));
  if (!parsers.has(grammar)) {
    const promise = (async () => {
      // loads the WASM runtime once; a failed init is forgotten so a later call can retry
      initPromise ??= Parser.init().catch((err) => {
        initPromise = null;
        throw err;
      });
      await initPromise;

      const Language = getLanguageClass(); // available only now, after init
      if (!Language?.load) throw new Error("web-tree-sitter: Language class not found after init()");

      const language = await Language.load(path.join(wasmDir(), WASM[grammar]));
      const parser = new Parser();
      parser.setLanguage(language);
      // never let one pathological file stall the worker
      if (typeof parser.setTimeoutMicros === "function") parser.setTimeoutMicros(10_000_000);
      return parser;
    })();
    promise.catch(() => parsers.delete(grammar)); // a failed load is not cached forever
    parsers.set(grammar, promise);
  }
  return parsers.get(grammar);
}