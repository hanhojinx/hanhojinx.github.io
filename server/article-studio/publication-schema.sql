CREATE TABLE IF NOT EXISTS article_publications (
  id TEXT PRIMARY KEY,
  document TEXT NOT NULL,
  revision INTEGER NOT NULL,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  reading_minutes INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS article_publications_date ON article_publications (published_at DESC, id);
