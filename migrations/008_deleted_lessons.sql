-- When a lesson was deleted, and the name of the agent that deleted it (docs/agent-api.md). Null in
-- `deleted_at` means the lesson is on the shelf. Its revisions, tags and progress stay, so clearing
-- both columns restores it.
--
-- 001 to 007 are immutable; this file only adds columns. Older code never reads them and shows a
-- deleted lesson as a live one, so rolling the application back brings deleted lessons back to view.

ALTER TABLE lessons ADD COLUMN deleted_at INTEGER;
ALTER TABLE lessons ADD COLUMN deleted_by TEXT;
