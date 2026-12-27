-- Splits identifiers into words: "getUserById" → "get User By Id", "HTTPServer" → "HTTP Server",
-- "get_user_by_id" and "src/a.js" → separate words. IMMUTABLE so it can be used in an index/generated column.
CREATE OR REPLACE FUNCTION code_split(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT regexp_replace(
           regexp_replace(
             regexp_replace(t, '([a-z0-9])([A-Z])', '\1 \2', 'g'),
             '([A-Z]+)([A-Z][a-z])', '\1 \2', 'g'),
           '[^A-Za-z0-9]+', ' ', 'g')
$$;

-- What gets indexed: the original text (so exact identifiers still match) plus its split words
CREATE OR REPLACE FUNCTION code_search_text(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT t || ' ' || code_split(t)
$$;

-- Rebuild the chunk search vector: title weighs more than content
DROP INDEX IF EXISTS idx_chunks_tsv;
ALTER TABLE code_chunks DROP COLUMN IF EXISTS tsv;
ALTER TABLE code_chunks ADD COLUMN tsv tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('simple', code_search_text(title)),   'A') ||
  setweight(to_tsvector('simple', code_search_text(content)), 'B')
) STORED;
CREATE INDEX idx_chunks_tsv ON code_chunks USING GIN (tsv);