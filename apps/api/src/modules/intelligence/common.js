import { randomUUID } from "node:crypto";

export const newId = () => randomUUID();

const MAX_NODES = 400_000;
const NONE = new Set();
const COMMENT = new Set(["comment"]);

/** 1-based inclusive line range of a node. */
export function lineRange(node) {
  const s = node.startPosition;
  const e = node.endPosition;
  // a node that ends at column 0 of the next row really ends on the previous row
  const endRow = e.column === 0 && e.row > s.row ? e.row - 1 : e.row;
  return { startLine: s.row + 1, endLine: endRow + 1 };
}

/** True if the node has a direct child token of this type, e.g. `async`. */
export const hasToken = (node, type) => node.children.some((c) => c.type === type);

export const stripQuotes = (text) => text.replace(/^[`'"]|[`'"]$/g, "");

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Iterative depth-first walk. No recursion, so deeply nested code can't overflow the stack. */
export function* walk(root, skipTypes = NONE) {
  const stack = [root];
  let count = 0;
  while (stack.length) {
    const node = stack.pop();
    yield node;
    if (++count > MAX_NODES) return;
    if (skipTypes.has(node.type)) continue; // visited, but its children are not
    const kids = node.namedChildren;
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
}

/** The declaration line(s) up to the start of the body, e.g. "export async function load(id)". */
export function signatureOf(startRow, bodyNode, lines, { python = false } = {}) {
  let stop = bodyNode ? bodyNode.startPosition.row : startRow;
  if (python && bodyNode && stop > startRow) stop -= 1; // a Python body starts on its own line
  stop = Math.min(Math.max(stop, startRow), startRow + 3);
  const sig = lines
    .slice(startRow, stop + 1)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s*\{\s*$/, "")
    .replace(/\s*:\s*$/, "");
  return clip(sig, 240);
}

function cleanComment(raw) {
  return raw
    .replace(/^\s*\/\*+/, "")
    .replace(/\*+\/\s*$/, "")
    .split("\n")
    .map((l) => l.replace(/^\s*(\/\/+|#+|\*+)\s?/, "").trim())
    .filter(Boolean)
    .join(" ")
    .slice(0, 500);
}

/** The comment block directly above a node (JSDoc, // lines, # lines), or null. */
export function leadingComment(node, types = COMMENT) {
  let top = node.startPosition.row;
  let prev = node.previousSibling;
  const parts = [];
  while (prev && types.has(prev.type) && prev.endPosition.row >= top - 1) {
    const before = prev.previousSibling;
    if (before && before.endPosition.row === prev.startPosition.row) break; // trailing comment of earlier code
    parts.unshift(prev.text);
    top = prev.startPosition.row;
    prev = before;
  }
  if (!parts.length) return null;
  return { text: cleanComment(parts.join("\n")), startLine: top + 1 };
}

/** The innermost symbol whose line range contains `line` (a method wins over its class). */
export function enclosingSymbol(symbols, line) {
  let best = null;
  for (const s of symbols) {
    if (line < s.startLine || line > s.endLine) continue;
    const span = s.endLine - s.startLine;
    if (!best) { best = s; continue; }
    const bestSpan = best.endLine - best.startLine;
    if (span < bestSpan || (span === bestSpan && s.parentId)) best = s;
  }
  return best;
}

/** Merges identical references (same source symbol, kind, qualifier and name) into one row with a count. */
export function dedupeRelations(list, max = 1500) {
  const map = new Map();
  for (const r of list) {
    const key = `${r.kind}|${r.fromSymbolId ?? ""}|${r.qualifier ?? ""}|${r.name}`;
    const existing = map.get(key);
    if (existing) existing.count++;
    else if (map.size < max) map.set(key, { ...r, count: 1 });
  }
  return [...map.values()];
}