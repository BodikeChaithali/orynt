-- Local names an import creates: import { a as b } → { imported: "a", local: "b" }
ALTER TABLE code_imports ADD COLUMN IF NOT EXISTS bindings JSONB NOT NULL DEFAULT '[]';

-- Symbol-level references found in code: calls, extends, implements
CREATE TABLE IF NOT EXISTS code_relations (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  repository_id  UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  file_id        UUID NOT NULL REFERENCES repository_files(id) ON DELETE CASCADE,   -- file containing the reference
  from_symbol_id UUID REFERENCES code_symbols(id) ON DELETE CASCADE,                -- NULL = module-level code
  kind           TEXT NOT NULL,                                                      -- calls | extends | implements
  name           TEXT NOT NULL,                                                      -- the callee or base name as written
  qualifier      TEXT,                                                               -- this, self, super, or the object ("util" in util.shout())
  line           INT NOT NULL,                                                       -- first line where it appears
  ref_count      INT NOT NULL DEFAULT 1,
  to_symbol_id   UUID REFERENCES code_symbols(id) ON DELETE SET NULL,                -- filled by resolution
  to_file_id     UUID REFERENCES repository_files(id) ON DELETE SET NULL,
  resolved       BOOLEAN NOT NULL DEFAULT false                                      -- true when the exact symbol was found
);
CREATE INDEX IF NOT EXISTS idx_rel_repo ON code_relations(repository_id);
CREATE INDEX IF NOT EXISTS idx_rel_file ON code_relations(file_id);
CREATE INDEX IF NOT EXISTS idx_rel_from ON code_relations(from_symbol_id);
CREATE INDEX IF NOT EXISTS idx_rel_to   ON code_relations(to_symbol_id);

-- File → file edges, rolled up from imports and resolved relations. Rebuilt on every run.
CREATE TABLE IF NOT EXISTS file_dependencies (
  repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  from_file_id  UUID NOT NULL REFERENCES repository_files(id) ON DELETE CASCADE,
  to_file_id    UUID NOT NULL REFERENCES repository_files(id) ON DELETE CASCADE,
  import_count  INT NOT NULL DEFAULT 0,
  call_count    INT NOT NULL DEFAULT 0,
  inherit_count INT NOT NULL DEFAULT 0,
  first_line    INT,
  PRIMARY KEY (from_file_id, to_file_id)
);
CREATE INDEX IF NOT EXISTS idx_filedeps_repo ON file_dependencies(repository_id);
CREATE INDEX IF NOT EXISTS idx_filedeps_to   ON file_dependencies(to_file_id);