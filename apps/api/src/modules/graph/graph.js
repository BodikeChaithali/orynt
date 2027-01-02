import { query } from "../../db/pool.js";
import { HttpError } from "../../middleware/error.js";

const basename = (p) => p.slice(p.lastIndexOf("/") + 1);

/* ───────── pure algorithms (no database) ───────── */

/** edges: [{ from, to }] where `from` depends on `to`. Returns Map(to → [from…]): "who depends on X". */
export function reverseAdjacency(edges) {
  const map = new Map();
  for (const e of edges) {
    if (!map.has(e.to)) map.set(e.to, []);
    map.get(e.to).push(e.from);
  }
  return map;
}

/**
 * Breadth-first walk from `start` following `adjacency` (Map id → [ids]).
 * Returns every reachable node (not `start`) with its distance and the node it was reached through.
 *   truncated → stopped because maxNodes was reached
 *   deeper    → more nodes exist beyond maxDepth
 */
export function traverse({ start, adjacency, maxDepth = 3, maxNodes = 300 }) {
  const seen = new Map([[start, { depth: 0, via: null }]]);
  let frontier = [start];
  let truncated = false;

  for (let depth = 1; depth <= maxDepth && frontier.length; depth++) {
    const next = [];
    for (const id of frontier) {
      for (const n of adjacency.get(id) ?? []) {
        if (seen.has(n)) continue;
        if (seen.size - 1 >= maxNodes) { truncated = true; continue; }
        seen.set(n, { depth, via: id });
        next.push(n);
      }
    }
    frontier = next;
  }
  const deeper = frontier.some((id) => (adjacency.get(id) ?? []).some((n) => !seen.has(n)));
  const affected = [...seen].filter(([id]) => id !== start).map(([id, v]) => ({ id, ...v }));
  return { affected, truncated, deeper };
}

/**
 * Circular dependencies: strongly connected components with more than one node (Tarjan, iterative).
 * ids: all node ids. edges: [{ from, to }]. Self-loops are ignored. Largest groups first.
 */
export function findCycles(ids, edges) {
  const adj = new Map(ids.map((i) => [i, []]));
  for (const e of edges) if (adj.has(e.from) && adj.has(e.to)) adj.get(e.from).push(e.to);

  let counter = 0;
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const out = [];

  for (const root of ids) {
    if (index.has(root)) continue;
    index.set(root, counter); low.set(root, counter); counter++;
    stack.push(root); onStack.add(root);
    const work = [[root, 0]];

    while (work.length) {
      const frame = work[work.length - 1];
      const v = frame[0];
      const neighbours = adj.get(v);
      if (frame[1] < neighbours.length) {
        const w = neighbours[frame[1]++];
        if (!index.has(w)) {
          index.set(w, counter); low.set(w, counter); counter++;
          stack.push(w); onStack.add(w);
          work.push([w, 0]);
        } else if (onStack.has(w)) {
          low.set(v, Math.min(low.get(v), index.get(w)));
        }
      } else {
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1][0];
          low.set(parent, Math.min(low.get(parent), low.get(v)));
        }
        if (low.get(v) === index.get(v)) {
          const component = [];
          let w;
          do { w = stack.pop(); onStack.delete(w); component.push(w); } while (w !== v);
          if (component.length > 1) out.push(component);
        }
      }
    }
  }
  return out.sort((a, b) => b.length - a.length);
}

/* ───────── file graph ───────── */

/**
 * Nodes are files, edges are file → file dependencies.
 * Files are ranked by how connected they are (within the chosen folder); isolated files are hidden
 * unless includeIsolated is true. Ownership is NOT checked here: the route must verify the repository.
 */
export async function fileGraph({ repositoryId, limit = 120, prefix = "", includeIsolated = false }) {
  const [files, edges] = await Promise.all([
    query(
      `SELECT f.id, f.path, f.language, f.line_count AS "lineCount", coalesce(s.n, 0)::int AS "symbolCount"
       FROM repository_files f
       LEFT JOIN (SELECT file_id, count(*) AS n FROM code_symbols WHERE repository_id = $1 GROUP BY file_id) s ON s.file_id = f.id
       WHERE f.repository_id = $1`,
      [repositoryId],
    ),
    query(
      `SELECT from_file_id AS "from", to_file_id AS "to", import_count AS imports, call_count AS calls, inherit_count AS inherits
       FROM file_dependencies WHERE repository_id = $1`,
      [repositoryId],
    ),
  ]);

  const inScope = files.filter((f) => f.path.startsWith(prefix));
  const scopeIds = new Set(inScope.map((f) => f.id));
  const scopeEdges = edges.filter((e) => scopeIds.has(e.from) && scopeIds.has(e.to));

  const outDeg = new Map();
  const inDeg = new Map();
  for (const e of scopeEdges) {
    outDeg.set(e.from, (outDeg.get(e.from) ?? 0) + 1);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  }
  const degree = (id) => (outDeg.get(id) ?? 0) + (inDeg.get(id) ?? 0);

  const connected = inScope.filter((f) => degree(f.id) > 0);
  const pool = includeIsolated ? inScope : connected;
  const picked = [...pool].sort((a, b) => degree(b.id) - degree(a.id) || a.path.localeCompare(b.path)).slice(0, limit);
  const shown = new Set(picked.map((f) => f.id));

  const shownEdges = scopeEdges
    .filter((e) => shown.has(e.from) && shown.has(e.to))
    .map((e) => ({
      id: `${e.from}>${e.to}`,
      source: e.from,
      target: e.to,
      imports: e.imports,
      calls: e.calls,
      inherits: e.inherits,
      weight: e.imports + e.calls + e.inherits,
    }));

  return {
    nodes: picked.map((f) => ({
      id: f.id,
      path: f.path,
      label: basename(f.path),
      language: f.language,
      lineCount: f.lineCount,
      symbolCount: f.symbolCount,
      dependencies: outDeg.get(f.id) ?? 0, // files this one depends on
      dependents: inDeg.get(f.id) ?? 0,    // files that depend on this one
    })),
    edges: shownEdges,
    totals: { files: files.length, inScope: inScope.length, connected: connected.length, shown: picked.length, edges: shownEdges.length },
    truncated: pool.length > limit,
  };
}

async function requireFile(repositoryId, path) {
  const [file] = await query(`SELECT id, path FROM repository_files WHERE repository_id = $1 AND path = $2`, [repositoryId, path]);
  if (!file) throw new HttpError(404, "File not found in this repository");
  return file;
}

async function requireSymbol(repositoryId, id) {
  const [s] = await query(
    `SELECT s.id, s.qualified_name AS "qualifiedName", s.kind, s.start_line AS "startLine", s.end_line AS "endLine", f.path
     FROM code_symbols s JOIN repository_files f ON f.id = s.file_id
     WHERE s.id = $1 AND s.repository_id = $2`,
    [id, repositoryId],
  );
  if (!s) throw new HttpError(404, "Symbol not found in this repository");
  return s;
}

/* ───────── one file's neighbours ───────── */

export async function fileNeighbors({ repositoryId, path }) {
  const file = await requireFile(repositoryId, path);
  const [dependencies, dependents, packages] = await Promise.all([
    query(
      `SELECT f.id, f.path, d.import_count AS imports, d.call_count AS calls, d.inherit_count AS inherits
       FROM file_dependencies d JOIN repository_files f ON f.id = d.to_file_id
       WHERE d.from_file_id = $1 ORDER BY (d.import_count + d.call_count + d.inherit_count) DESC, f.path LIMIT 200`,
      [file.id],
    ),
    query(
      `SELECT f.id, f.path, d.import_count AS imports, d.call_count AS calls, d.inherit_count AS inherits
       FROM file_dependencies d JOIN repository_files f ON f.id = d.from_file_id
       WHERE d.to_file_id = $1 ORDER BY (d.import_count + d.call_count + d.inherit_count) DESC, f.path LIMIT 200`,
      [file.id],
    ),
    query(
      `SELECT source, count(*)::int AS uses FROM code_imports
       WHERE file_id = $1 AND resolved_path IS NULL AND NOT is_relative GROUP BY source ORDER BY uses DESC, source LIMIT 50`,
      [file.id],
    ),
  ]);
  return { file, dependencies, dependents, packages };
}

/* ───────── file-level impact ───────── */

const byDepth = (items) => {
  const out = {};
  for (const i of items) out[i.depth] = (out[i.depth] ?? 0) + 1;
  return out;
};

/** Every file that transitively depends on `path`, grouped by distance. */
export async function impactFile({ repositoryId, path, depth = 3, limit = 300 }) {
  const file = await requireFile(repositoryId, path);
  const [files, edges] = await Promise.all([
    query(`SELECT id, path FROM repository_files WHERE repository_id = $1`, [repositoryId]),
    query(`SELECT from_file_id AS "from", to_file_id AS "to" FROM file_dependencies WHERE repository_id = $1`, [repositoryId]),
  ]);
  const pathById = new Map(files.map((f) => [f.id, f.path]));

  const { affected, truncated, deeper } = traverse({ start: file.id, adjacency: reverseAdjacency(edges), maxDepth: depth, maxNodes: limit });
  const list = affected
    .map((a) => ({ id: a.id, path: pathById.get(a.id), depth: a.depth, via: pathById.get(a.via) }))
    .sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path));

  return {
    target: { type: "file", id: file.id, path: file.path },
    depth,
    total: list.length,
    percentOfRepo: files.length ? Math.round((list.length / files.length) * 1000) / 10 : 0,
    byDepth: byDepth(list),
    affected: list,
    truncated,
    deeper,
  };
}

/* ───────── symbol-level impact ───────── */

const CALLERS_SQL = `
  SELECT r.from_symbol_id AS "from", r.to_symbol_id AS "to", r.kind, r.line, r.file_id AS "fileId"
  FROM code_relations r
  WHERE r.repository_id = $1 AND r.resolved AND r.to_symbol_id = ANY($2::uuid[])
    AND (r.from_symbol_id IS NULL OR r.from_symbol_id <> r.to_symbol_id)
  LIMIT 5000`;

/**
 * Every symbol that transitively calls, extends or implements `symbolId`.
 * Changing a class also seeds its methods. References made by module-level code (no enclosing
 * symbol) cannot be walked further and are reported separately as `topLevel`.
 */
export async function impactSymbol({ repositoryId, symbolId, depth = 3, limit = 300 }) {
  const target = await requireSymbol(repositoryId, symbolId);
  const seeds = [symbolId];
  if (target.kind === "class") {
    seeds.push(...(await query(`SELECT id FROM code_symbols WHERE parent_id = $1`, [symbolId])).map((r) => r.id));
  }

  const seen = new Map(seeds.map((id) => [id, { depth: 0, via: null, kind: null }]));
  const topLevel = new Map();
  let frontier = seeds;
  let truncated = false;

  for (let level = 1; level <= depth && frontier.length; level++) {
    const rows = await query(CALLERS_SQL, [repositoryId, frontier]);
    const next = [];
    for (const r of rows) {
      if (!r.from) {
        const key = `${r.fileId}:${r.to}`;
        if (!topLevel.has(key)) topLevel.set(key, { fileId: r.fileId, line: r.line, to: r.to, depth: level });
        continue;
      }
      if (seen.has(r.from)) continue;
      if (seen.size - seeds.length >= limit) { truncated = true; continue; }
      seen.set(r.from, { depth: level, via: r.to, kind: r.kind });
      next.push(r.from);
    }
    frontier = next;
  }

  let deeper = false;
  if (frontier.length) {
    const more = await query(`${CALLERS_SQL.replace("LIMIT 5000", "")} AND (r.from_symbol_id IS NOT NULL) LIMIT 50`, [repositoryId, frontier]);
    deeper = more.some((r) => !seen.has(r.from));
  }

  const ids = [...seen.keys()];
  const details = new Map(
    (await query(
      `SELECT s.id, s.qualified_name AS "qualifiedName", s.kind, s.start_line AS "startLine", s.end_line AS "endLine", f.path
       FROM code_symbols s JOIN repository_files f ON f.id = s.file_id WHERE s.id = ANY($1::uuid[])`,
      [ids],
    )).map((s) => [s.id, s]),
  );
  const fileIds = [...new Set([...topLevel.values()].map((t) => t.fileId))];
  const filePaths = new Map(
    (await query(`SELECT id, path FROM repository_files WHERE id = ANY($1::uuid[])`, [fileIds])).map((f) => [f.id, f.path]),
  );

  const affected = [...seen]
    .filter(([, v]) => v.depth > 0)
    .map(([id, v]) => ({ ...details.get(id), depth: v.depth, via: details.get(v.via)?.qualifiedName ?? null, relation: v.kind }))
    .sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path) || a.startLine - b.startLine);

  const top = [...topLevel.values()]
    .map((t) => ({ path: filePaths.get(t.fileId), line: t.line, target: details.get(t.to)?.qualifiedName ?? null, depth: t.depth }))
    .sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path) || a.line - b.line);

  return {
    target: { type: "symbol", ...target },
    depth,
    total: affected.length,
    files: new Set([...affected.map((a) => a.path), ...top.map((t) => t.path)]).size,
    byDepth: byDepth(affected),
    affected,
    topLevel: top,
    truncated,
    deeper,
  };
}

/* ───────── symbol graph ───────── */

const EXPAND_SQL = `
  SELECT r.from_symbol_id AS "from", r.to_symbol_id AS "to", r.kind, r.ref_count AS count, r.line
  FROM code_relations r
  WHERE r.repository_id = $1 AND r.resolved
    AND r.from_symbol_id IS NOT NULL AND r.to_symbol_id IS NOT NULL AND r.from_symbol_id <> r.to_symbol_id
    AND (r.from_symbol_id = ANY($2::uuid[]) OR r.to_symbol_id = ANY($2::uuid[]))
  LIMIT 5000`;

/** Symbols around a file (`path`) or a single symbol, with the resolved calls/extends/implements between them. */
export async function symbolGraph({ repositoryId, path = null, symbolId = null, depth = 1, limit = 150 }) {
  let start;
  if (path) {
    const file = await requireFile(repositoryId, path);
    start = (await query(`SELECT id FROM code_symbols WHERE file_id = $1 ORDER BY start_line LIMIT $2`, [file.id, limit])).map((r) => r.id);
  } else {
    await requireSymbol(repositoryId, symbolId);
    start = [symbolId];
  }

  const nodes = new Set(start);
  const edges = new Map();
  let frontier = [...start];
  let truncated = false;

  for (let level = 0; level < depth && frontier.length; level++) {
    const rows = await query(EXPAND_SQL, [repositoryId, frontier]);
    const next = [];
    for (const r of rows) {
      for (const id of [r.from, r.to]) {
        if (nodes.has(id)) continue;
        if (nodes.size >= limit) { truncated = true; continue; }
        nodes.add(id);
        next.push(id);
      }
      const key = `${r.from}>${r.to}:${r.kind}`;
      const e = edges.get(key);
      if (e) {
        e.count += r.count;
        e.line = Math.min(e.line, r.line);
      } else {
        edges.set(key, { id: key, source: r.from, target: r.to, kind: r.kind, count: r.count, line: r.line });
      }
    }
    frontier = next;
  }

  const startSet = new Set(start);
  const details = await query(
    `SELECT s.id, s.name, s.qualified_name AS "qualifiedName", s.kind, s.is_exported AS "isExported",
            s.start_line AS "startLine", s.end_line AS "endLine", f.path
     FROM code_symbols s JOIN repository_files f ON f.id = s.file_id WHERE s.id = ANY($1::uuid[])`,
    [[...nodes]],
  );
  return {
    nodes: details.map((s) => ({ ...s, reference: `${s.path}:${s.startLine}-${s.endLine}`, isStart: startSet.has(s.id) })),
    edges: [...edges.values()].filter((e) => nodes.has(e.source) && nodes.has(e.target)),
    truncated,
  };
}

/* ───────── cycles ───────── */

export async function fileCycles({ repositoryId, maxGroups = 20, maxFiles = 40 }) {
  const [files, edges] = await Promise.all([
    query(`SELECT id, path FROM repository_files WHERE repository_id = $1`, [repositoryId]),
    query(`SELECT from_file_id AS "from", to_file_id AS "to" FROM file_dependencies WHERE repository_id = $1`, [repositoryId]),
  ]);
  const pathById = new Map(files.map((f) => [f.id, f.path]));
  const groups = findCycles(files.map((f) => f.id), edges);
  return {
    total: groups.length,
    cycles: groups.slice(0, maxGroups).map((g) => ({
      size: g.length,
      files: g.slice(0, maxFiles).map((id) => ({ id, path: pathById.get(id) })).sort((a, b) => a.path.localeCompare(b.path)),
    })),
  };
}