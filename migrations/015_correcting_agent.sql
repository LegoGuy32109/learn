-- The name of the agent that sent a revision, for the mark on a corrected Card. Null when no label was
-- used, for every revision from before this, and when the learner brought a revision back.
ALTER TABLE lesson_revisions ADD COLUMN agent TEXT;
