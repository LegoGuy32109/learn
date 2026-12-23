-- Finds an account's answers of the last weeks without reading all of its events (docs/api-v1.md,
-- "Wrong answers").
--
-- 001 to 016 are immutable; this file only adds an index.

CREATE INDEX progress_events_recent_idx ON progress_events(account_id, received_at);
