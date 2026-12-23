-- Archived lessons: the lessons one account has put away, so its shelf stays short. Archiving hides
-- a lesson from the shelf's lists and changes nothing else: its revisions, its progress and its
-- learning URL stay as they are. Restoring deletes the row.
-- 001 to 003 are immutable; this file only adds a table. Older code never reads it, so rolling the
-- application back needs no change here, and `DROP TABLE archived_lessons` removes it completely.

CREATE TABLE archived_lessons (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  lesson_id TEXT NOT NULL REFERENCES lessons(id),
  archived_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, lesson_id)
);
