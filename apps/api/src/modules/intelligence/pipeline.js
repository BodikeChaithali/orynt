import fs from "node:fs/promises";
import path from "node:path";
import { pool } from "../../db/pool.js";
import { analyzeFile } from "./analyze.js";
import { resolveRepoRelations } from "./relations.js";
import { resolveImport } from "./resolve.js";

/** Bump whenever extraction or chunking logic changes: every file is then re-analyzed. */
export const PARSE_VERSION = 2;

const BATCH_FILES = 50;
const BATCH_ROWS = 500;

const yieldToEventLoop = () => new Promise((resolve) => setImmediate(resolve));

function* slices(arr, size) {
  for (let i = 0; i < arr.length; i += size) yield arr.slice(i, i + size);
}

/** What goes in repository_files.parse_error (null when the file was analyzed cleanly). */
function parseNote(a) {
  if (a.status === "errors") return "Syntax errors: results may be incomplete";
  if (a.status === "failed") return `Parser failed (${a.error}); used line-based chunks`;
  return null;
}

/** Replaces everything stored for these files in ONE transaction: never half-saved data. */
async function saveBatch(repositoryId, results) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const fileIds = results.map((r) => r.file.id);
    await client.query(`DELETE FROM code_relations WHERE file_id = ANY($1::uuid[])`, [fileIds]);
    await client.query(`DELETE FROM code_chunks    WHERE file_id = ANY($1::uuid[])`, [fileIds]);
    await client.query(`DELETE FROM code_symbols   WHERE file_id = ANY($1::uuid[])`, [fileIds]);
    await client.query(`DELETE FROM code_imports   WHERE file_id = ANY($1::uuid[])`, [fileIds]);

    const symbolRows = results.flatMap((r) =>
      r.symbols.map((s) => ({
        id: s.id, file_id: r.file.id, name: s.name, qualified_name: s.qualifiedName, kind: s.kind,
        parent_id: s.parentId, signature: s.signature, doc: s.doc, is_exported: s.exported,
        is_async: s.isAsync, start_line: s.startLine, end_line: s.endLine,
      })),
    );
    for (const rows of slices(symbolRows, BATCH_ROWS)) {
      await client.query(
        `INSERT INTO code_symbols (id, repository_id, file_id, name, qualified_name, kind, parent_id,
                                   signature, doc, is_exported, is_async, start_line, end_line)
         SELECT t.id, $2::uuid, t.file_id, t.name, t.qualified_name, t.kind, t.parent_id,
                t.signature, t.doc, t.is_exported, t.is_async, t.start_line, t.end_line
         FROM jsonb_to_recordset($1::jsonb) AS t(id uuid, file_id uuid, name text, qualified_name text,
              kind text, parent_id uuid, signature text, doc text, is_exported boolean,
              is_async boolean, start_line int, end_line int)`,
        [JSON.stringify(rows), repositoryId],
      );
    }

    const importRows = results.flatMap((r) =>
      r.imports.map((i) => ({
        file_id: r.file.id, kind: i.kind, source: i.source, names: i.names, bindings: i.bindings ?? [],
        is_relative: i.source.startsWith("."), line: i.line,
      })),
    );
    for (const rows of slices(importRows, BATCH_ROWS)) {
      await client.query(
        `INSERT INTO code_imports (repository_id, file_id, kind, source, names, bindings, is_relative, line)
         SELECT $2::uuid, t.file_id, t.kind, t.source, t.names, t.bindings, t.is_relative, t.line
         FROM jsonb_to_recordset($1::jsonb) AS t(file_id uuid, kind text, source text, names jsonb,
              bindings jsonb, is_relative boolean, line int)`,
        [JSON.stringify(rows), repositoryId],
      );
    }

    const chunkRows = results.flatMap((r) =>
      r.chunks.map((c) => ({
        file_id: r.file.id, symbol_id: c.symbolId, chunk_index: c.chunkIndex, kind: c.kind, title: c.title,
        start_line: c.startLine, end_line: c.endLine, content: c.content, content_hash: c.contentHash,
        char_count: c.charCount, token_estimate: c.tokenEstimate,
      })),
    );
    for (const rows of slices(chunkRows, BATCH_ROWS)) {
      await client.query(
        `INSERT INTO code_chunks (repository_id, file_id, symbol_id, chunk_index, kind, title, start_line,
                                  end_line, content, content_hash, char_count, token_estimate)
         SELECT $2::uuid, t.file_id, t.symbol_id, t.chunk_index, t.kind, t.title, t.start_line,
                t.end_line, t.content, t.content_hash, t.char_count, t.token_estimate
         FROM jsonb_to_recordset($1::jsonb) AS t(file_id uuid, symbol_id uuid, chunk_index int, kind text,
              title text, start_line int, end_line int, content text, content_hash text,
              char_count int, token_estimate int)`,
        [JSON.stringify(rows), repositoryId],
      );
    }

    // raw references; the links to their targets are filled in afterwards by resolveRepoRelations
    const relationRows = results.flatMap((r) =>
      (r.relations ?? []).map((x) => ({
        file_id: r.file.id, from_symbol_id: x.fromSymbolId, kind: x.kind, name: x.name,
        qualifier: x.qualifier, line: x.line, ref_count: x.count ?? 1,
      })),
    );
    for (const rows of slices(relationRows, BATCH_ROWS)) {
      await client.query(
        `INSERT INTO code_relations (repository_id, file_id, from_symbol_id, kind, name, qualifier, line, ref_count)
         SELECT $2::uuid, t.file_id, t.from_symbol_id, t.kind, t.name, t.qualifier, t.line, t.ref_count
         FROM jsonb_to_recordset($1::jsonb) AS t(file_id uuid, from_symbol_id uuid, kind text, name text,
              qualifier text, line int, ref_count int)`,
        [JSON.stringify(rows), repositoryId],
      );
    }

    // Mark these files as analyzed at their current content hash
    await client.query(
      `UPDATE repository_files f
       SET parsed_hash = f.content_hash, parse_version = $2, parse_error = x.err
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, err text)
       WHERE f.id = x.id`,
      [JSON.stringify(results.map((r) => ({ id: r.file.id, err: r.note }))), PARSE_VERSION],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Points every import at the repo file it refers to (recomputed each run: files may have been added). */
async function resolveRepoImports(repositoryId) {
  const { rows: paths } = await pool.query(`SELECT path FROM repository_files WHERE repository_id = $1`, [repositoryId]);
  const files = new Set(paths.map((r) => r.path));
  const { rows } = await pool.query(
    `SELECT i.id, i.source, i.names, i.resolved_path, f.path
     FROM code_imports i JOIN repository_files f ON f.id = i.file_id
     WHERE i.repository_id = $1`,
    [repositoryId],
  );

  const changes = [];
  for (const r of rows) {
    const resolved = resolveImport({ fromPath: r.path, source: r.source, names: r.names, files });
    if (resolved !== (r.resolved_path ?? null)) changes.push({ id: r.id, p: resolved });
  }
  for (const batch of slices(changes, 1000)) {
    await pool.query(
      `UPDATE code_imports c SET resolved_path = x.p
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, p text) WHERE c.id = x.id`,
      [JSON.stringify(batch)],
    );
  }
}

/**
 * Analyzes every file that is new, changed, or was analyzed by an older parser version
 * (or all files when `force` is true), saves the results, links imports and relations across
 * files, and returns the repository totals. Unchanged files are skipped: incremental indexing.
 */
export async function runIntelligence({ repositoryId, root, force = false, onProgress }) {
  const { rows: pending } = await pool.query(
    `SELECT id, path, language FROM repository_files
     WHERE repository_id = $1
       AND ($3::boolean OR parsed_hash IS DISTINCT FROM content_hash OR parse_version IS DISTINCT FROM $2::int)
     ORDER BY path`,
    [repositoryId, PARSE_VERSION, force],
  );
  const { rows: [{ total }] } = await pool.query(
    `SELECT count(*)::int AS total FROM repository_files WHERE repository_id = $1`,
    [repositoryId],
  );
  console.log(`🔎 analyzing ${pending.length} of ${total} files (${total - pending.length} unchanged)`);

  let done = 0;
  for (const batch of slices(pending, BATCH_FILES)) {
    const results = [];
    for (const file of batch) {
      let source;
      try {
        source = await fs.readFile(path.join(root, file.path), "utf8");
      } catch (err) {
        results.push({ file, symbols: [], imports: [], relations: [], chunks: [], note: `Could not read file (${err.code ?? "error"})` });
        continue;
      }
      const analysis = await analyzeFile({ path: file.path, language: file.language, source });
      results.push({ file, ...analysis, note: parseNote(analysis) });
      await yieldToEventLoop(); // keeps the worker responsive so queue locks keep renewing
    }
    await saveBatch(repositoryId, results);
    done += batch.length;
    await onProgress?.(done, pending.length);
  }

  await resolveRepoImports(repositoryId);
  const links = await resolveRepoRelations(repositoryId); // always re-run: a changed file can affect others

  const { rows: [totals] } = await pool.query(
    `SELECT
       (SELECT count(*) FROM code_symbols WHERE repository_id = $1)::int AS symbols,
       (SELECT count(*) FROM code_chunks  WHERE repository_id = $1)::int AS chunks,
       (SELECT count(*) FROM code_imports WHERE repository_id = $1)::int AS imports`,
    [repositoryId],
  );
  return { ...totals, relations: links.relations, resolvedRelations: links.resolved, fileDependencies: links.fileDependencies, analyzed: pending.length, total };
}