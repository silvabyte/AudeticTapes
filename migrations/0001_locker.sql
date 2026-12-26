-- The Locker relay: ciphertext only. No emails, names, IPs or anything else
-- about the fan. A locker is a random id plus the SHA-256 of a write token.

CREATE TABLE lockers (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- Write rate limit: writes counted in the current window.
  window_started_at INTEGER NOT NULL DEFAULT 0,
  window_writes INTEGER NOT NULL DEFAULT 0,
  -- The newest compacted state (base64url ciphertext) and the batch cursor
  -- it includes.
  snapshot TEXT,
  snapshot_covers INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE batches (
  cursor INTEGER PRIMARY KEY AUTOINCREMENT,
  locker_id TEXT NOT NULL REFERENCES lockers (id) ON DELETE CASCADE,
  device TEXT NOT NULL,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  UNIQUE (locker_id, device, seq)
);

CREATE INDEX batches_by_locker ON batches (locker_id, cursor);

-- A passkey-wrapped copy of the locker secret. The id is the passkey's user
-- handle, so a new device can find its slot before it knows the locker.
CREATE TABLE slots (
  id TEXT PRIMARY KEY,
  locker_id TEXT NOT NULL REFERENCES lockers (id) ON DELETE CASCADE,
  wrapped TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX slots_by_locker ON slots (locker_id);
