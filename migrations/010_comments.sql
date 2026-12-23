-- What a learner wrote for their agents (docs/api-v1.md, "Comments"). A comment belongs to the
-- account and to nothing else: `path`, `place`, `quote` and `context_json` say where it was made, and
-- none of them is a foreign key, so it stays readable after its lesson changes or goes. Deleting one
-- removes the row.
--
-- 001 to 009 are immutable; this file only adds a table.

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  body TEXT NOT NULL,
  surface TEXT NOT NULL,
  path TEXT NOT NULL,
  place TEXT NOT NULL,
  quote TEXT,
  context_json TEXT NOT NULL,
  written_at INTEGER NOT NULL,
  changed_at INTEGER NOT NULL
);

CREATE INDEX comments_account_id_idx ON comments(account_id, changed_at, id);
