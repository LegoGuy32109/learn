-- Replies to a comment (docs/api-v1.md, "Comments"). A comment and its replies are a thread. `label_id`
-- says who wrote a reply: the learner's own have none. `position` is the order in which the server
-- got them, because a device can send one that was written offline before another arrived.
--
-- 001 to 013 are immutable; this file only adds a table and columns.

CREATE TABLE comment_replies (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  comment_id TEXT NOT NULL REFERENCES comments(id),
  position INTEGER NOT NULL,
  body TEXT NOT NULL,
  label_id TEXT REFERENCES agent_labels(id),
  agent TEXT,
  written_at INTEGER NOT NULL,
  changed_at INTEGER NOT NULL
);

CREATE INDEX comment_replies_account_id_idx ON comment_replies(account_id, comment_id, position);

-- When the thread was settled, and by which agent. The learner has no name there.
ALTER TABLE comments ADD COLUMN settled_at INTEGER;
ALTER TABLE comments ADD COLUMN settled_by TEXT;
-- The newest reply the learner has seen, as a time.
ALTER TABLE comments ADD COLUMN read_at INTEGER;

-- What a change that is not about a lesson is about: the comment.
ALTER TABLE agent_changes ADD COLUMN subject_id TEXT;
