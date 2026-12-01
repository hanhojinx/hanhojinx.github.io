CREATE TABLE IF NOT EXISTS studio_owner (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  username TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS studio_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS studio_sessions_expiry ON studio_sessions (expires_at);

CREATE TABLE IF NOT EXISTS studio_login_throttle (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_slot_at INTEGER NOT NULL
);
