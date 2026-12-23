-- Managing the ways into an account (docs/api-v1.md, "Phone sign-in"): a name for each passkey, a date
-- on one the learner removed, and a recovery code that adds a passkey when every device is lost.
--
-- A removed passkey keeps its row, so a session that it opened is known to be over. Only the hash of a
-- recovery code is stored. `recovery_hash` on an invite names the code it was opened with; using the
-- invite replaces that code, so both work once. `recovery_attempts` counts wrong codes for an hour.
--
-- 001 to 010 are immutable; this file only adds columns and tables.

ALTER TABLE passkey_credentials ADD COLUMN name TEXT;
ALTER TABLE passkey_credentials ADD COLUMN removed_at INTEGER;
ALTER TABLE sign_in_invites ADD COLUMN recovery_hash TEXT;

CREATE TABLE recovery_codes (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  code_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE recovery_attempts (
  id TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);

CREATE INDEX recovery_attempts_address_idx ON recovery_attempts(address, attempted_at);
