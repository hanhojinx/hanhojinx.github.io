CREATE TABLE IF NOT EXISTS notes (
 id TEXT PRIMARY KEY,
 message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 1000),
 created_at TEXT NOT NULL,
 reply TEXT,
 hidden INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, last_post INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS notes_visible_date ON notes (hidden, created_at DESC);
