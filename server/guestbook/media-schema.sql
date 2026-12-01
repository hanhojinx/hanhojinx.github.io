CREATE TABLE IF NOT EXISTS note_media (
  note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 8388608),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS note_media_chunks (
  note_id TEXT NOT NULL REFERENCES note_media(note_id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  bytes_b64 TEXT NOT NULL,
  PRIMARY KEY (note_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS note_media_date ON note_media(created_at);

CREATE TRIGGER IF NOT EXISTS note_media_quota
BEFORE INSERT ON note_media
WHEN (SELECT COALESCE(SUM(size_bytes), 0) FROM note_media) + NEW.size_bytes > 134217728
  OR (SELECT COALESCE(SUM(size_bytes), 0) FROM note_media
      WHERE created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')) + NEW.size_bytes > 33554432
BEGIN
  SELECT RAISE(ABORT, 'guestbook_media_quota');
END;
