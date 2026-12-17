-- One row per visitor session: its own copy of the simulated environment and all action state, as JSON.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL,  -- optimistic locking: a save only applies to the version it was based on
  write_id TEXT NOT NULL,    -- marks the save that the audit rows of the same batch belong to
  state TEXT NOT NULL
);
CREATE INDEX sessions_created_at ON sessions (created_at);

-- Append-only audit log. seq is the number in the event ID ("ae-12" -> 12).
CREATE TABLE audit_events (
  session_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  incident_id TEXT NOT NULL,
  event TEXT NOT NULL,
  PRIMARY KEY (session_id, seq)
);
