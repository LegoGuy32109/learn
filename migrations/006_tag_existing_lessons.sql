-- Every lesson that exists when this runs gets the tag `tokio`, archived ones too. Lessons created
-- afterwards get only the tags they are given. It changes no lesson and no progress.
-- To undo it: DELETE FROM lesson_tags WHERE tag = 'tokio'

INSERT OR IGNORE INTO lesson_tags(account_id, lesson_id, tag, created_at)
SELECT owner_account_id, id, 'tokio', created_at FROM lessons;
