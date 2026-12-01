CREATE TABLE IF NOT EXISTS article_drafts (
  id TEXT PRIMARY KEY,
  document TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  saved_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS article_drafts_saved ON article_drafts (saved_at DESC);
