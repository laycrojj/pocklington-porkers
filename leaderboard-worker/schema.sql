-- One row per nickname per board. "all" is all-time; "2026" is the season starting August 2026.
CREATE TABLE IF NOT EXISTS scores (
  board      TEXT    NOT NULL,
  name_key   TEXT    NOT NULL,
  name       TEXT    NOT NULL,
  score      INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (board, name_key)
);
CREATE INDEX IF NOT EXISTS scores_ranked ON scores (board, score DESC, created_at);

-- Games in progress. Each is used once, then deleted.
CREATE TABLE IF NOT EXISTS runs (
  id         TEXT    PRIMARY KEY,
  started_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS runs_started ON runs (started_at);
