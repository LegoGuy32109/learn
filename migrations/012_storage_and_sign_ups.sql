-- Limits on what one account can store, and on how many accounts are made (docs/api-v1.md, "Limits").
--
-- Each progress stream counts the events ever stored for its Lesson, in every epoch, and their size.
-- `last_push` names the push that raised the counts last, so a push and its events are stored together
-- or not at all. The counts of the streams that exist are filled in below.
--
-- `sign_ups` counts new accounts for a day. It does not name the account, so deleting an account does
-- not free its place. The address is a keyed hash.
--
-- 001 to 011 are immutable; this file only adds columns and a table.

ALTER TABLE progress_streams ADD COLUMN stored_events INTEGER NOT NULL DEFAULT 0;
ALTER TABLE progress_streams ADD COLUMN stored_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE progress_streams ADD COLUMN last_push TEXT;

UPDATE progress_streams SET
  stored_events = (SELECT COUNT(*) FROM progress_events e JOIN lesson_revisions r ON r.id = e.lesson_revision_id WHERE e.account_id = progress_streams.account_id AND r.lesson_id = progress_streams.lesson_id)
    + (SELECT COUNT(*) FROM navigation_events e JOIN lesson_revisions r ON r.id = e.lesson_revision_id WHERE e.account_id = progress_streams.account_id AND r.lesson_id = progress_streams.lesson_id),
  stored_bytes = (SELECT COALESCE(SUM(LENGTH(e.payload_json) + 200), 0) FROM progress_events e JOIN lesson_revisions r ON r.id = e.lesson_revision_id WHERE e.account_id = progress_streams.account_id AND r.lesson_id = progress_streams.lesson_id)
    + (SELECT COALESCE(SUM(LENGTH(e.payload_json) + 200), 0) FROM navigation_events e JOIN lesson_revisions r ON r.id = e.lesson_revision_id WHERE e.account_id = progress_streams.account_id AND r.lesson_id = progress_streams.lesson_id);

CREATE TABLE sign_ups (
  id TEXT PRIMARY KEY,
  address_hash TEXT NOT NULL,
  signed_up_at INTEGER NOT NULL
);

CREATE INDEX sign_ups_at_idx ON sign_ups(signed_up_at);
