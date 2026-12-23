-- Labels and the log of what agents change (docs/agent-api.md).
--
-- agent_labels: the phrases one account gave its agents. The phrase is stored as it is, because
-- Settings shows its prompt again. It opens lessons and nothing about signing in, and the learner can
-- replace it. A replaced or turned off label keeps its row with `revoked_at`, so a call with it gets a
-- clear answer and the phrase is never given to anyone else.
--
-- agent_changes: one row for each lesson a labeled call changed. `agent` is the name the caller gave.
-- `before_json` is what the action replaced, such as the tags the lesson had. The hourly limit counts
-- these rows.
--
-- 001 to 006 are immutable; this file only adds tables. Older code never reads them, so rolling the
-- application back needs no change here.

CREATE TABLE agent_labels (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  phrase TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);

CREATE INDEX agent_labels_account_id_idx ON agent_labels(account_id);

CREATE TABLE agent_changes (
  id INTEGER PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  label_id TEXT NOT NULL REFERENCES agent_labels(id),
  agent TEXT NOT NULL,
  action TEXT NOT NULL,
  lesson_id TEXT REFERENCES lessons(id),
  before_json TEXT NOT NULL,
  address TEXT,
  user_agent TEXT,
  changed_at INTEGER NOT NULL
);

CREATE INDEX agent_changes_account_id_idx ON agent_changes(account_id, changed_at);
CREATE INDEX agent_changes_label_id_idx ON agent_changes(label_id, changed_at);
