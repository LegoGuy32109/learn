// Deleting lessons for good. It empties every table of them in one transaction, naming each table
// itself, because the database does not enforce foreign keys everywhere. Only the lesson's ID stays.
import type { Client } from "../db.ts";
import type { AccountMemory } from "./accounts.ts";

export interface ErasureRepository {
  /**
   * Delete for good those of these lessons that the account archived or that were deleted. Answers
   * which of the named ones are gone now, also from an earlier try. Any other is left as it is.
   */
  erase(accountId: string, lessonIds: string[]): Promise<string[]>;
  /** Every lesson the account deleted for good. */
  erased(accountId: string): Promise<string[]>;
}

/** The named lessons that the first statement below found to be the account's and put away. */
const GONE =
  "SELECT lesson_id FROM erased_lessons WHERE account_id = ?1 AND lesson_id IN (SELECT value FROM json_each(?2))";
const REVISIONS = `SELECT id FROM lesson_revisions WHERE lesson_id IN (${GONE})`;
const COMMENTS = `SELECT id FROM comments WHERE account_id = ?1 AND json_extract(context_json, '$.lessonId') IN (${GONE})`;

/**
 * One statement for each table, a row before what it points at. A test holds this list to the schema.
 * The rows of the change log stay, because the hourly limit counts them, and say nothing of the lesson.
 */
const REMOVALS = [
  `DELETE FROM progress_events WHERE lesson_revision_id IN (${REVISIONS})`,
  `DELETE FROM navigation_events WHERE lesson_revision_id IN (${REVISIONS})`,
  `DELETE FROM progress_streams WHERE lesson_id IN (${GONE})`,
  `DELETE FROM archived_lessons WHERE lesson_id IN (${GONE})`,
  `DELETE FROM lesson_tags WHERE lesson_id IN (${GONE})`,
  `UPDATE agent_changes SET subject_id = NULL, before_json = '{}' WHERE subject_id IN (${COMMENTS})`,
  `DELETE FROM comment_replies WHERE account_id = ?1 AND comment_id IN (${COMMENTS})`,
  `DELETE FROM comments WHERE account_id = ?1 AND json_extract(context_json, '$.lessonId') IN (${GONE})`,
  `UPDATE agent_changes SET lesson_id = NULL, before_json = '{}' WHERE lesson_id IN (${GONE})`,
  `DELETE FROM lesson_sources WHERE lesson_revision_id IN (${REVISIONS})`,
  `DELETE FROM lesson_revisions WHERE lesson_id IN (${GONE})`,
  `DELETE FROM lessons WHERE id IN (${GONE})`,
];

export class TursoErasureRepository implements ErasureRepository {
  constructor(
    private db: Client,
    private clock: () => number = Date.now,
  ) {}

  async erase(accountId: string, lessonIds: string[]): Promise<string[]> {
    const named = JSON.stringify(lessonIds);
    await this.db.batch(
      [
        {
          sql: `INSERT OR IGNORE INTO erased_lessons(lesson_id, account_id, erased_at)
            SELECT l.id, l.owner_account_id, ?3 FROM lessons l
            WHERE l.owner_account_id = ?1 AND l.id IN (SELECT value FROM json_each(?2))
              AND (l.deleted_at IS NOT NULL OR EXISTS (SELECT 1 FROM archived_lessons a WHERE a.account_id = ?1 AND a.lesson_id = l.id))`,
          args: [accountId, named, this.clock()],
        },
        ...REMOVALS.map((sql) => ({ sql, args: [accountId, named] })),
      ],
      "immediate",
    );
    const result = await this.db.execute({
      sql: GONE,
      args: [accountId, named],
    });
    return result.rows.map((row) => String(row.lesson_id));
  }

  async erased(accountId: string): Promise<string[]> {
    const result = await this.db.execute({
      sql: "SELECT lesson_id FROM erased_lessons WHERE account_id = ? ORDER BY erased_at",
      args: [accountId],
    });
    return result.rows.map((row) => String(row.lesson_id));
  }
}

/** An in-memory repository that holds something of a lesson. */
export interface LessonMemory {
  forgetLesson(
    accountId: string,
    lessonId: string,
    revisionIds: string[],
  ): void;
}

/** The in-memory twin, over the other in-memory repositories. */
export class MemoryErasureRepository
  implements ErasureRepository, AccountMemory
{
  private gone = new Map<string, string>();

  constructor(
    private lessons: LessonMemory & {
      /** The revisions of a lesson the account put away, or null when it is on the shelf or not the account's. */
      putAway(accountId: string, lessonId: string): string[] | null;
    },
    private memories: LessonMemory[],
  ) {}

  erase(accountId: string, lessonIds: string[]): Promise<string[]> {
    for (const lessonId of lessonIds) {
      const revisionIds = this.lessons.putAway(accountId, lessonId);
      if (!revisionIds) continue;
      for (const memory of [...this.memories, this.lessons]) {
        memory.forgetLesson(accountId, lessonId, revisionIds);
      }
      this.gone.set(lessonId, accountId);
    }
    return Promise.resolve(
      lessonIds.filter((id) => this.gone.get(id) === accountId),
    );
  }

  erased(accountId: string): Promise<string[]> {
    return Promise.resolve(
      [...this.gone].flatMap(([id, owner]) => (owner === accountId ? id : [])),
    );
  }

  forgetAccount(accountId: string): void {
    for (const [id, owner] of this.gone) {
      if (owner === accountId) this.gone.delete(id);
    }
  }
}
