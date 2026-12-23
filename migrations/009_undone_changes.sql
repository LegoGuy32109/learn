-- When the learner undid a change an agent made (docs/api-v1.md, "Undoing changes"). Null means the
-- change stands. The row stays, because the log is the record of what happened.
--
-- 001 to 008 are immutable; this file only adds a column.

ALTER TABLE agent_changes ADD COLUMN undone_at INTEGER;
