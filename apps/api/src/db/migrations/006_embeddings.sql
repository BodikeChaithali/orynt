CREATE EXTENSION IF NOT EXISTS vector;

-- One vector per distinct chunk content, per model. Keyed by content hash (not chunk id), so a
-- re-sync that rebuilds chunk rows still finds the vectors of unchanged content.
CREATE TABLE IF NOT EXISTS chunk_embeddings (
  repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  model         TEXT NOT NULL,           -- e.g. gemini:gemini-embedding-001@768
  content_hash  TEXT NOT NULL,           -- matches code_chunks.content_hash
  embedding     vector(768) NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (repository_id, model, content_hash)
);

CREATE INDEX IF NOT EXISTS idx_chunks_hash ON code_chunks(repository_id, content_hash);

ALTER TABLE repositories
  ADD COLUMN IF NOT EXISTS embedded_count  INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS embedding_model TEXT,
  ADD COLUMN IF NOT EXISTS embedding_error TEXT;