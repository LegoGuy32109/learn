-- Lessons the learner deleted for good (docs/api-v1.md, "Deleting for good"). The lesson and everything
-- about it is gone from the other tables. Its ID stays here with the time, because a device that has a
-- copy learns from it that the copy has to go too.
--
-- 001 to 012 are immutable; this file only adds a table.

CREATE TABLE erased_lessons (
  lesson_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  erased_at INTEGER NOT NULL
);

CREATE INDEX erased_lessons_account_id_idx ON erased_lessons(account_id, erased_at);
