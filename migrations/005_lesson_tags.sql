-- Lesson tags: the words one account files its lessons under, set by the learner or by an agent.
-- A tag exists while a lesson carries it, so there is no table of tags to keep in step.
-- 001 to 004 are immutable; this file only adds a table. Older code never reads it, so rolling the
-- application back needs no change here, and `DROP TABLE lesson_tags` removes it completely.

CREATE TABLE lesson_tags (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  lesson_id TEXT NOT NULL REFERENCES lessons(id),
  tag TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, lesson_id, tag)
);
