import { createHash } from "node:crypto";

export const LIMITS = {
  maxChars: 3200,   // a chunk never exceeds this (about 900 tokens of code)
  maxLines: 150,
  mergeBelow: 900,  // pieces smaller than this may be merged with neighbours...
  mergeUpTo: 1800,  // ...as long as the merged chunk stays under this
  overlap: 4,       // lines shared between windows when a long block must be cut by size
  hardMax: 8000,    // safety cap for a single enormous line
};

const sha = (s) => createHash("sha256").update(s).digest("hex");

function sizeOf(lines, s, e) {
  let n = 0;
  for (let i = s - 1; i < e; i++) n += lines[i].length + 1;
  return n;
}

/** Shrinks [s, e] so it starts and ends on non-blank lines. Returns null if everything is blank. */
function trimRange(lines, s, e) {
  while (s <= e && lines[s - 1].trim() === "") s++;
  while (e >= s && lines[e - 1].trim() === "") e--;
  return s <= e ? { start: s, end: e } : null;
}

/**
 * Splits [start, end] into windows within the limits, preferring to cut on blank lines
 * (and before Markdown headings). Blocks cut purely by size share a few lines of overlap.
 */
export function windowSplit(lines, start, end, { headingBreak = false } = {}) {
  const out = [];
  let s = start;
  while (s <= end) {
    let e = s;
    let chars = 0;
    let lastBlank = -1;
    let charsAtBlank = 0;
    let reason = "end";

    while (e <= end) {
      const text = lines[e - 1];
      const len = text.length + 1;
      if (e > s) {
        if (chars + len > LIMITS.maxChars || e - s + 1 > LIMITS.maxLines) { reason = "size"; break; }
        if (headingBreak && /^#{1,6}\s/.test(text) && chars >= 400) { reason = "heading"; break; }
      }
      chars += len;
      if (text.trim() === "") { lastBlank = e; charsAtBlank = chars; }
      e++;
    }

    let cut = e - 1;
    if (reason === "size" && lastBlank > s && charsAtBlank >= LIMITS.maxChars * 0.4) {
      cut = lastBlank; // a clean cut on a blank line beats a cut mid-statement
      reason = "blank";
    }
    const r = trimRange(lines, s, cut);
    if (r) out.push(r);
    if (cut >= end) break;
    s = reason === "size" ? Math.max(cut + 1 - LIMITS.overlap, s + 1) : cut + 1;
  }
  return out;
}

function pushGap(units, lines, s, e, owner) {
  const r = trimRange(lines, s, e);
  if (!r) return;
  const kind = owner ? (units.length === 0 ? "header" : "body") : "module";
  units.push({ start: r.start, end: r.end, symbols: [], gap: true, kind, owner });
}

/** Cuts [start, end] into symbol units plus the "gaps" (imports, top-level code) between them. */
function partition(lines, start, end, items, owner, absorbTail) {
  const units = [];
  let cursor = start;

  for (const sym of items) {
    const last = units[units.length - 1];
    if (last && !last.gap && sym.startLine < cursor) {
      // shares lines with the previous symbol (const a = 1, b = 2)
      last.symbols.push(sym);
      last.end = Math.min(end, Math.max(last.end, sym.endLine));
      cursor = last.end + 1;
      continue;
    }
    const s = Math.max(cursor, sym.docStartLine ?? sym.startLine); // the comment above belongs to the symbol
    if (s > end) continue;
    const e = Math.min(end, Math.max(sym.endLine, s));
    if (s > cursor) pushGap(units, lines, cursor, s - 1, owner);
    units.push({ start: s, end: e, symbols: [sym], gap: false, kind: sym.kind, owner });
    cursor = e + 1;
  }

  if (cursor <= end) {
    const tail = trimRange(lines, cursor, end);
    const last = units[units.length - 1];
    if (tail && absorbTail && last && tail.end - tail.start < 2) last.end = tail.end; // a class's closing brace
    else if (tail) pushGap(units, lines, tail.start, tail.end, owner);
  }
  return units;
}

const fits = (lines, u) => u.end - u.start + 1 <= LIMITS.maxLines && sizeOf(lines, u.start, u.end) <= LIMITS.maxChars;

/** Oversized unit → split a class into header + members, or a long function into windows. */
function expand(unit, lines, childrenOf, depth) {
  if (fits(lines, unit)) return [unit];

  if (!unit.gap && unit.symbols.length === 1 && depth < 6) {
    const kids = childrenOf(unit.symbols[0]);
    if (kids.length) {
      const sub = partition(lines, unit.start, unit.end, kids, unit.symbols[0], true);
      if (sub.length > 1) return sub.flatMap((u) => expand(u, lines, childrenOf, depth + 1));
    }
  }
  const parts = windowSplit(lines, unit.start, unit.end);
  return parts.map((r, i) => ({ ...unit, start: r.start, end: r.end, partIndex: i + 1, partCount: parts.length }));
}

/** Merges neighbouring small pieces (same owner) so we don't create hundreds of tiny chunks. */
function mergeSmall(pieces, lines) {
  const out = [];
  for (const p of pieces) {
    const size = sizeOf(lines, p.start, p.end);
    const prev = out[out.length - 1];
    if (
      prev && !prev.partCount && !p.partCount && prev.owner === p.owner &&
      prev.size < LIMITS.mergeBelow && size < LIMITS.mergeBelow &&
      sizeOf(lines, prev.start, p.end) <= LIMITS.mergeUpTo &&
      p.end - prev.start + 1 <= LIMITS.maxLines
    ) {
      prev.end = p.end;
      prev.symbols = prev.symbols.concat(p.symbols);
      prev.merged = true;
      prev.size = sizeOf(lines, prev.start, p.end);
      continue;
    }
    out.push({ ...p, size });
  }
  return out;
}

function describe(p) {
  const part = p.partCount > 1 ? ` (part ${p.partIndex}/${p.partCount})` : "";
  const single = !p.merged && p.symbols.length === 1 ? p.symbols[0] : null;
  let kind = p.kind;
  let title;

  if (single) {
    kind = single.kind;
    title = single.qualifiedName + part;
  } else if (p.symbols.length) {
    const names = [...new Set(p.symbols.map((s) => s.qualifiedName))];
    kind = "group";
    title = names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3} more` : "") + part;
  } else if (p.merged) {
    kind = p.owner ? "body" : "module";
    title = p.owner ? `${p.owner.qualifiedName} (members)` : "module-level code";
  } else if (p.kind === "header" && p.owner) title = `${p.owner.qualifiedName} (header)${part}`;
  else if (p.kind === "body" && p.owner) title = `${p.owner.qualifiedName} (members)${part}`;
  else if (p.kind === "module") title = `module-level code${part}`;
  else title = `lines ${p.start}-${p.end}`;

  return { kind, title, start: p.start, end: p.end, symbolId: single?.id ?? null };
}

function makeChunk(lines, { kind, title, start, end, symbolId = null }, index) {
  let content = lines.slice(start - 1, end).join("\n");
  if (content.length > LIMITS.hardMax) content = content.slice(0, LIMITS.hardMax);
  return {
    symbolId,
    chunkIndex: index,
    kind,
    title,
    startLine: start,
    endLine: end,
    content,
    contentHash: sha(content),
    charCount: content.length,
    tokenEstimate: Math.ceil(content.length / 3.5),
  };
}

/** Chunks a parsed file along its symbol boundaries. `symbols` come from the Task 3 extractors. */
export function buildChunks({ lines, symbols }) {
  const byParent = new Map();
  for (const s of symbols) {
    if (!byParent.has(s.parentId)) byParent.set(s.parentId, []);
    byParent.get(s.parentId).push(s);
  }
  for (const list of byParent.values()) list.sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine);
  const childrenOf = (sym) => byParent.get(sym.id) ?? [];

  const units = partition(lines, 1, lines.length, byParent.get(null) ?? [], null, false);
  const pieces = units.flatMap((u) => expand(u, lines, childrenOf, 0));
  return mergeSmall(pieces, lines).map((p, i) => makeChunk(lines, describe(p), i));
}

/** Line-based chunking for files without a grammar (Markdown, SQL, Go, Java, config…). */
export function lineChunks(lines, language) {
  const all = trimRange(lines, 1, lines.length);
  if (!all) return [];
  const isDoc = language === "Markdown";
  return windowSplit(lines, all.start, all.end, { headingBreak: isDoc }).map((r, i) => {
    let title = `lines ${r.start}-${r.end}`;
    if (isDoc) {
      for (let n = r.start; n <= r.end; n++) {
        const m = /^#{1,6}\s+(.*)$/.exec(lines[n - 1]);
        if (m) { title = m[1].trim().slice(0, 80); break; }
      }
    }
    return makeChunk(lines, { kind: isDoc ? "doc" : "lines", title, start: r.start, end: r.end }, i);
  });
}