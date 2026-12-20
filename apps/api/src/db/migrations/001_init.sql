CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS repositories (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  source_type    TEXT NOT NULL CHECK (source_type IN ('github', 'zip')),
  source_url     TEXT,
  upload_path    TEXT,
  branch         TEXT,
  commit_sha     TEXT,
  status         TEXT NOT NULL DEFAULT 'queued'
                 CHECK (status IN ('queued','cloning','extracting','scanning','parsing','indexing','ready','failed')),
  progress       INT  NOT NULL DEFAULT 0,
  error          TEXT,
  file_count     INT  NOT NULL DEFAULT 0,
  total_bytes    BIGINT NOT NULL DEFAULT 0,
  language_stats JSONB NOT NULL DEFAULT '{}',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_repositories_user ON repositories(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS repository_files (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  path          TEXT NOT NULL,
  language      TEXT NOT NULL,
  size_bytes    INT  NOT NULL,
  line_count    INT  NOT NULL,
  content_hash  TEXT NOT NULL,
  UNIQUE (repository_id, path)
);
CREATE INDEX IF NOT EXISTS idx_files_repo ON repository_files(repository_id);