-- Which files have been analyzed, with which parser version
ALTER TABLE repository_files
  ADD COLUMN IF NOT EXISTS parsed_hash   TEXT,
  ADD COLUMN IF NOT EXISTS parse_version INT,
  ADD COLUMN IF NOT EXISTS parse_error   TEXT;

-- Totals shown on the dashboard
ALTER TABLE repositories
  ADD COLUMN IF NOT EXISTS symbol_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS chunk_count  INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS import_count INT NOT NULL DEFAULT 0;

-- Functions, classes, methods, interfaces, types, enums, constants...
CREATE TABLE IF NOT EXISTS code_symbols (
  id             UUID PRIMARY KEY,
  repository_id  UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  file_id        UUID NOT NULL REFERENCES repository_files(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  qualified_name TEXT NOT NULL,          -- e.g. "UserService.create"
  kind           TEXT NOT NULL,
  parent_id      UUID,                   -- the class a method belongs to
  signature      TEXT,
  doc            TEXT,
  is_exported    BOOLEAN NOT NULL DEFAULT false,
  is_async       BOOLEAN NOT NULL DEFAULT false,
  start_line     INT NOT NULL,           -- 1-based, inclusive
  end_line       INT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_symbols_repo_name ON code_symbols(repository_id, name);
CREATE INDEX IF NOT EXISTS idx_symbols_repo_kind ON code_symbols(repository_id, kind);
CREATE INDEX IF NOT EXISTS idx_symbols_file      ON code_symbols(file_id);

-- import / require / from-import / export-from, plus the repo file each one points to
CREATE TABLE IF NOT EXISTS code_imports (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  file_id       UUID NOT NULL REFERENCES repository_files(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  source        TEXT NOT NULL,           -- the module specifier as written
  names         JSONB NOT NULL DEFAULT '[]',
  is_relative   BOOLEAN NOT NULL DEFAULT false,
  resolved_path TEXT,                    -- repo file it resolves to (powers the dependency graph later)
  line          INT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_imports_repo ON code_imports(repository_id);
CREATE INDEX IF NOT EXISTS idx_imports_file ON code_imports(file_id);

-- Semantic chunks: the unit we will embed and retrieve in later steps
CREATE TABLE IF NOT EXISTS code_chunks (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  repository_id  UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  file_id        UUID NOT NULL REFERENCES repository_files(id) ON DELETE CASCADE,
  symbol_id      UUID,                   -- set when the chunk is exactly one symbol
  chunk_index    INT NOT NULL,
  kind           TEXT NOT NULL,
  title          TEXT NOT NULL,
  start_line     INT NOT NULL,
  end_line       INT NOT NULL,
  content        TEXT NOT NULL,
  content_hash   TEXT NOT NULL,          -- lets embeddings be reused when a chunk is unchanged
  char_count     INT NOT NULL,
  token_estimate INT NOT NULL,
  tsv            tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED
);
CREATE INDEX IF NOT EXISTS idx_chunks_repo ON code_chunks(repository_id);
CREATE INDEX IF NOT EXISTS idx_chunks_file ON code_chunks(file_id, chunk_index);
CREATE INDEX IF NOT EXISTS idx_chunks_tsv  ON code_chunks USING GIN (tsv);