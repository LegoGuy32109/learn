-- What agents note about the learner (docs/api-v1.md, "Memory"). A row is one wording. The wordings of
-- one note share `note_id`, and the one with no `ended_at` stands. `label_id` says who wrote it: the
-- learner's own have none, and no agent can replace those.
--
-- 001 to 015 are immutable; this file only adds a table.

CREATE TABLE agent_memories (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  kind TEXT NOT NULL CHECK (kind IN ('goal', 'preference', 'known', 'misconception', 'request')),
  topic TEXT,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 600),
  basis TEXT NOT NULL CHECK (basis IN ('said', 'shown', 'inferred')),
  evidence_json TEXT NOT NULL,
  label_id TEXT REFERENCES agent_labels(id),
  agent TEXT,
  created_at INTEGER NOT NULL,
  ended_at INTEGER,
  ended_by TEXT
);

CREATE INDEX agent_memories_account_id_idx ON agent_memories(account_id, created_at);
-- Of two replacements of one wording only the first gets in.
CREATE UNIQUE INDEX agent_memories_current_idx ON agent_memories(note_id) WHERE ended_at IS NULL;
