-- The message that led to each automatic block, kept for later review in D1 only. The daily cleanup removes old rows.
CREATE TABLE blocked_messages (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
