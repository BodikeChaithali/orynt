import { pool } from "../../db/pool.js";
import { resolveImport } from "./resolve.js";

const BASE_KINDS = new Set(["extends", "implements"]);
const DOTS_ONLY = /^\.+$/; // Python: "from . import x"

// When one name is defined twice in a file, prefer the more "definition-like" symbol
const RANK = { class: 0, function: 0, interface: 1, type: 1, enum: 1, namespace: 1, constant: 2, variable: 3, method: 3 };

function register(map, key, symbol) {
  let inner = map.get(key);
  if (!inner) map.set(key, (inner = new Map()));
  const current = inner.get(symbol.name);
  if (!current || (RANK[symbol.kind] ?? 3) < (RANK[current.kind] ?? 3)) inner.set(symbol.name, symbol);
}

/** `from . import models` names a module (app/models.py) rather than a symbol inside __init__.py. */
function isModuleFile(filePath, name) {
  const flat = filePath.replace(/\/__init__\.py$/, ".py");
  return flat === `${name}.py` || flat.endsWith(`/${name}.py`);
}

/**
 * Pure function: no database.
 *   files:     [{ id, path }]
 *   symbols:   [{ id, fileId, name, kind, parentId, exported }]
 *   imports:   [{ fileId, kind, source, names, bindings, resolvedPath, line }]
 *   relations: [{ id, fileId, fromSymbolId, kind, name, qualifier, count, toSymbolId, toFileId, resolved }]
 * Returns { updates, edges, resolved, total }: `updates` only lists relations whose link changed.
 */
export function resolveRelations({ files, symbols, imports, relations }) {
  const fileByPath = new Map(files.map((f) => [f.path, f.id]));
  const pathById = new Map(files.map((f) => [f.id, f.path]));
  const pathSet = new Set(fileByPath.keys());

  const symById = new Map();
  const topByFile = new Map();
  const membersByParent = new Map();
  for (const s of symbols) {
    symById.set(s.id, s);
    if (s.parentId) register(membersByParent, s.parentId, s);
    else register(topByFile, s.fileId, s);
  }

  const importsByFile = new Map();
  for (const imp of imports) {
    if (!importsByFile.has(imp.fileId)) importsByFile.set(imp.fileId, []);
    importsByFile.get(imp.fileId).push(imp);
  }

  // local name → what it refers to: { imported, targetFileId }
  const bindingsByFile = new Map();
  for (const imp of imports) {
    if (!imp.bindings?.length) continue;
    const fromPath = pathById.get(imp.fileId);
    let map = bindingsByFile.get(imp.fileId);
    if (!map) bindingsByFile.set(imp.fileId, (map = new Map()));
    for (const b of imp.bindings) {
      if (!b.local) continue;
      let targetPath = imp.resolvedPath ?? null;
      let imported = b.imported;
      if (DOTS_ONLY.test(imp.source)) {
        // "from . import tools": each name may be its own module, so resolve them one by one
        targetPath = resolveImport({ fromPath, source: imp.source, names: [b.imported], files: pathSet });
        if (targetPath && isModuleFile(targetPath, b.imported)) imported = "*";
      }
      map.set(b.local, { imported, targetFileId: targetPath ? fileByPath.get(targetPath) ?? null : null });
    }
  }

  /** The symbol a file exports under `name`, following `export * from` / `export { x } from` barrels. */
  function findExported(fileId, name, depth = 0) {
    const sym = topByFile.get(fileId)?.get(name);
    if (sym) return { symbol: sym };
    if (depth >= 3) return null;
    for (const imp of importsByFile.get(fileId) ?? []) {
      if (imp.kind !== "export-from") continue;
      if (!imp.names?.includes(name) && !imp.names?.includes("*")) continue;
      const target = fileByPath.get(imp.resolvedPath ?? "");
      if (!target || target === fileId) continue;
      const hit = findExported(target, name, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  /** What `import x from "./a"` (or require) refers to. */
  function defaultExport(fileId) {
    const top = topByFile.get(fileId);
    if (!top) return null;
    if (top.has("default")) return top.get("default");
    if (top.has("module.exports")) return top.get("module.exports");
    const exported = [...top.values()].filter((s) => s.exported && (s.kind === "function" || s.kind === "class"));
    return exported.length === 1 ? exported[0] : null;
  }

  const bases = new Map(); // class/interface id → ids of its resolved base classes

  function lookupMember(cls, name, seen) {
    if (!cls || seen.has(cls.id)) return null;
    seen.add(cls.id);
    const own = membersByParent.get(cls.id)?.get(name);
    if (own) return own;
    for (const baseId of bases.get(cls.id) ?? []) {
      const hit = lookupMember(symById.get(baseId), name, seen);
      if (hit) return hit;
    }
    return null;
  }

  const classOf = (s) => (!s ? null : s.kind === "class" ? s : s.parentId ? symById.get(s.parentId) ?? null : null);

  /** → { symbol } when the exact symbol is known, { fileId } when only the target file is, or null. */
  function resolveTarget(rel) {
    const binds = bindingsByFile.get(rel.fileId);
    const from = rel.fromSymbolId ? symById.get(rel.fromSymbolId) : null;
    const q = rel.qualifier;

    if (!q) {
      const b = binds?.get(rel.name);
      if (b) {
        if (!b.targetFileId) return null; // an external package
        if (b.imported === "*" || b.imported === "default") {
          const d = defaultExport(b.targetFileId);
          return d ? { symbol: d } : { fileId: b.targetFileId };
        }
        const hit = findExported(b.targetFileId, b.imported);
        return hit ? { symbol: hit.symbol } : { fileId: b.targetFileId };
      }
      const local = topByFile.get(rel.fileId)?.get(rel.name);
      return local ? { symbol: local } : null;
    }

    if (q === "this" || q === "self" || q === "cls") {
      const hit = lookupMember(classOf(from), rel.name, new Set());
      return hit ? { symbol: hit } : null;
    }
    if (q === "super") {
      const cls = classOf(from);
      for (const baseId of bases.get(cls?.id) ?? []) {
        const hit = lookupMember(symById.get(baseId), rel.name, new Set());
        if (hit) return { symbol: hit };
      }
      return null;
    }

    const b = binds?.get(q);
    if (b) {
      if (!b.targetFileId) return null;
      if (b.imported === "*") {
        const hit = findExported(b.targetFileId, rel.name);
        return hit ? { symbol: hit.symbol } : { fileId: b.targetFileId };
      }
      const owner = b.imported === "default" ? defaultExport(b.targetFileId) : findExported(b.targetFileId, b.imported)?.symbol;
      if (owner?.kind === "class") {
        const hit = lookupMember(owner, rel.name, new Set());
        if (hit) return { symbol: hit };
      }
      return { fileId: b.targetFileId };
    }

    const cls = topByFile.get(rel.fileId)?.get(q); // Foo.staticMethod() inside the file that defines Foo
    if (cls?.kind === "class") {
      const hit = lookupMember(cls, rel.name, new Set());
      if (hit) return { symbol: hit };
    }
    return null;
  }

  const outcome = new Map();
  // pass 1: inheritance, so that this.x() and super.x() can walk up the class hierarchy
  for (const rel of relations) {
    if (!BASE_KINDS.has(rel.kind)) continue;
    const t = resolveTarget(rel);
    outcome.set(rel.id, t);
    if (t?.symbol && rel.fromSymbolId) {
      if (!bases.has(rel.fromSymbolId)) bases.set(rel.fromSymbolId, []);
      bases.get(rel.fromSymbolId).push(t.symbol.id);
    }
  }
  // pass 2: calls
  for (const rel of relations) if (!BASE_KINDS.has(rel.kind)) outcome.set(rel.id, resolveTarget(rel));

  const updates = [];
  const edges = new Map();
  const edge = (from, to) => {
    const key = `${from}|${to}`;
    let e = edges.get(key);
    if (!e) edges.set(key, (e = { from_file_id: from, to_file_id: to, import_count: 0, call_count: 0, inherit_count: 0, first_line: null }));
    return e;
  };

  let resolved = 0;
  for (const rel of relations) {
    const t = outcome.get(rel.id);
    const toSymbolId = t?.symbol?.id ?? null;
    const toFileId = t?.symbol ? t.symbol.fileId : t?.fileId ?? null;
    const ok = Boolean(t?.symbol);
    if (ok) resolved++;
    if (toSymbolId !== (rel.toSymbolId ?? null) || toFileId !== (rel.toFileId ?? null) || ok !== Boolean(rel.resolved)) {
      updates.push({ id: rel.id, sid: toSymbolId, fid: toFileId, ok });
    }
    if (toFileId && toFileId !== rel.fileId) {
      const e = edge(rel.fileId, toFileId);
      if (BASE_KINDS.has(rel.kind)) e.inherit_count += rel.count ?? 1;
      else e.call_count += rel.count ?? 1;
    }
  }
  for (const imp of imports) {
    const toFileId = imp.resolvedPath ? fileByPath.get(imp.resolvedPath) : null;
    if (!toFileId || toFileId === imp.fileId) continue;
    const e = edge(imp.fileId, toFileId);
    e.import_count++;
    e.first_line = e.first_line === null ? imp.line : Math.min(e.first_line, imp.line);
  }

  return { updates, edges: [...edges.values()], resolved, total: relations.length };
}

function* slices(arr, size) {
  for (let i = 0; i < arr.length; i += size) yield arr.slice(i, i + size);
}

/** Resolves every reference of a repository and rebuilds its file → file dependency edges. */
export async function resolveRepoRelations(repositoryId) {
  const rows = async (sql) => (await pool.query(sql, [repositoryId])).rows;
  const [files, symbols, imports, relations] = await Promise.all([
    rows(`SELECT id, path FROM repository_files WHERE repository_id = $1`),
    rows(`SELECT id, file_id AS "fileId", name, kind, parent_id AS "parentId", is_exported AS exported
          FROM code_symbols WHERE repository_id = $1`),
    rows(`SELECT file_id AS "fileId", kind, source, names, bindings, resolved_path AS "resolvedPath", line
          FROM code_imports WHERE repository_id = $1`),
    rows(`SELECT id, file_id AS "fileId", from_symbol_id AS "fromSymbolId", kind, name, qualifier,
                 ref_count AS count, to_symbol_id AS "toSymbolId", to_file_id AS "toFileId", resolved
          FROM code_relations WHERE repository_id = $1`),
  ]);

  const result = resolveRelations({ files, symbols, imports, relations });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const batch of slices(result.updates, 1000)) {
      await client.query(
        `UPDATE code_relations r SET to_symbol_id = x.sid, to_file_id = x.fid, resolved = x.ok
         FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, sid uuid, fid uuid, ok boolean)
         WHERE r.id = x.id`,
        [JSON.stringify(batch)],
      );
    }
    await client.query(`DELETE FROM file_dependencies WHERE repository_id = $1`, [repositoryId]);
    for (const batch of slices(result.edges, 1000)) {
      await client.query(
        `INSERT INTO file_dependencies (repository_id, from_file_id, to_file_id, import_count, call_count, inherit_count, first_line)
         SELECT $2::uuid, t.from_file_id, t.to_file_id, t.import_count, t.call_count, t.inherit_count, t.first_line
         FROM jsonb_to_recordset($1::jsonb) AS t(from_file_id uuid, to_file_id uuid, import_count int,
              call_count int, inherit_count int, first_line int)`,
        [JSON.stringify(batch), repositoryId],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  return { relations: result.total, resolved: result.resolved, fileDependencies: result.edges.length };
}