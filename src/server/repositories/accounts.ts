// An account as a whole. Removing one removes everything it has, in one transaction.
import type { Client } from "../db.ts";

export interface AccountRepository {
  /** Remove the account and all that is its own, for good. */
  remove(accountId: string): Promise<void>;
}

/** The lessons of the account, and their revisions. Another account's rows can only point at these by mistake. */
const LESSONS = "SELECT id FROM lessons WHERE owner_account_id = ?1";
const REVISIONS = `SELECT id FROM lesson_revisions WHERE lesson_id IN (${LESSONS})`;

/**
 * One statement for each table, a row before what it points at. A test holds this list to the schema,
 * so a table that names an account cannot be forgotten here.
 */
const REMOVALS = [
  `DELETE FROM progress_events WHERE account_id = ?1 OR lesson_revision_id IN (${REVISIONS})`,
  `DELETE FROM navigation_events WHERE account_id = ?1 OR lesson_revision_id IN (${REVISIONS})`,
  `DELETE FROM progress_streams WHERE account_id = ?1 OR lesson_id IN (${LESSONS})`,
  `DELETE FROM archived_lessons WHERE account_id = ?1 OR lesson_id IN (${LESSONS})`,
  `DELETE FROM lesson_tags WHERE account_id = ?1 OR lesson_id IN (${LESSONS})`,
  "DELETE FROM comment_replies WHERE account_id = ?1",
  "DELETE FROM comments WHERE account_id = ?1",
  "DELETE FROM agent_memories WHERE account_id = ?1",
  "DELETE FROM agent_changes WHERE account_id = ?1",
  "DELETE FROM agent_labels WHERE account_id = ?1",
  `DELETE FROM lesson_sources WHERE lesson_revision_id IN (${REVISIONS})`,
  `DELETE FROM lesson_revisions WHERE lesson_id IN (${LESSONS})`,
  "DELETE FROM lessons WHERE owner_account_id = ?1",
  "DELETE FROM erased_lessons WHERE account_id = ?1",
  "DELETE FROM recovery_codes WHERE account_id = ?1",
  "DELETE FROM sign_in_invites WHERE account_id = ?1",
  "DELETE FROM webauthn_challenges WHERE account_id = ?1",
  "DELETE FROM passkey_credentials WHERE account_id = ?1",
  "DELETE FROM api_tokens WHERE account_id = ?1",
  "DELETE FROM accounts WHERE id = ?1",
];

export class TursoAccountRepository implements AccountRepository {
  constructor(private db: Client) {}

  async remove(accountId: string): Promise<void> {
    await this.db.batch(
      REMOVALS.map((sql) => ({ sql, args: [accountId] })),
      "immediate",
    );
  }
}

/** An in-memory repository that holds something of an account. */
export interface AccountMemory {
  forgetAccount(accountId: string): void;
}

/** The in-memory twin, over the other in-memory repositories. */
export class MemoryAccountRepository implements AccountRepository {
  constructor(private memories: AccountMemory[]) {}

  remove(accountId: string): Promise<void> {
    for (const memory of this.memories) memory.forgetAccount(accountId);
    return Promise.resolve();
  }
}
