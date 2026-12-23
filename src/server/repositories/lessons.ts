import type { Client, Row } from "../db.ts";
import type { AccountMemory } from "./accounts.ts";
import {
  DeletedLessonError,
  NotFoundError,
  StaleRevisionError,
  LessonsFullError,
  TooManyLessonsError,
} from "../errors.ts";
import type {
  RevisionListing,
  RevisionStatus,
  ShelfLessonReply,
  TagCount,
  TaggedLesson,
} from "../../shared/api/v1.d.ts";
import type {
  Lesson,
  NormalizedLesson,
  Source,
} from "../../shared/lessons/types.d.ts";

import type { Taught } from "../../shared/learning/corrections.js";
import type { LessonMemory } from "./erasures.ts";

/** The most lessons one account can have, deleted ones included. */
export const MAX_LESSONS = 500;

/** What the lessons of one account can take, with every revision. 500 lessons of a common size take about 12 MB. */
export const MAX_LESSON_STORAGE = 25_000_000;

/** What the account in `?` has stored as lessons. */
const STORED = `(SELECT COALESCE(SUM(LENGTH(r.content_json) + LENGTH(r.provenance_json) + LENGTH(r.instructional_title) + LENGTH(r.assumed_knowledge)
    + (SELECT COALESCE(SUM(LENGTH(s.title) + LENGTH(s.locator) + COALESCE(LENGTH(s.captured_text), 0)), 0) FROM lesson_sources s WHERE s.lesson_revision_id = r.id)), 0)
  FROM lesson_revisions r JOIN lessons l ON l.id = r.lesson_id WHERE l.owner_account_id = ?)`;

/** What a document takes there, counted the same way. */
function sizeOf(document: ResolvedLesson["normalizedLesson"]): number {
  const { sources, provenance, ...content } = document;
  return [
    JSON.stringify(content),
    JSON.stringify(provenance),
    String(content.title),
    String(content.assumedKnowledge),
    ...sources.flatMap((source) => [
      String(source.title),
      String(source.locator),
      String(source.capturedText ?? ""),
    ]),
  ].reduce((sum, text) => sum + text.length, 0);
}

export interface ResolvedLesson {
  schemaVersion: number;
  fingerprint: string;
  normalizedLesson: NormalizedLesson;
}

export interface StoredRevision {
  lessonId: string;
  revisionId: string;
  revisionNumber: number;
  status: RevisionStatus;
  fingerprint: string;
  content: Lesson;
  createdAt: number;
  /** The name the agent gave that sent it with a label, or null. */
  agent: string | null;
}

/** What a revision teaches, without its sources. */
export interface RevisionContent {
  lessonId: string;
  revisionId: string;
  revisionNumber: number;
  content: Taught & Pick<Lesson, "title">;
}

/**
 * `lesson_revisions.fingerprint` is unique for each account, so a revision that brings back an earlier
 * one's content is stored as `<fingerprint>#<revision number>`. Nothing outside this file sees that.
 */
function repeatedFingerprint(fingerprint: string, revisionNumber: number) {
  return `${fingerprint}#${revisionNumber}`;
}

function plainFingerprint(stored: unknown): string {
  return String(stored).split("#")[0];
}

/** The same in SQL. */
const plainSql = (column: string) =>
  `CASE WHEN instr(${column}, '#') THEN substr(${column}, 1, instr(${column}, '#') - 1) ELSE ${column} END`;

/** One shelf card's worth of a lesson: its identity and its newest revision. Content is not included,
 * and the route adds the progress, which another repository owns. */
export type ShelfLesson = Omit<ShelfLessonReply, "progress">;

/** A deleted lesson, with when it went and the name of the agent that deleted it. */
export interface DeletedLesson extends ShelfLesson {
  deletedAt: number;
  deletedBy: string | null;
}

/** Tags to add to a lesson and tags to take off it. */
export interface TagChange {
  add: string[];
  remove: string[];
}

/** What an agent's change to a lesson can replace. The change log keeps it. */
export interface LessonStanding {
  lessonId: string;
  revisionId: string;
  archived: boolean;
  tags: string[];
}

/**
 * A deleted lesson is on nobody's shelf: only `deletedLessons`, `isDeleted`, `restore` and
 * `learnableRevision` still find it. Sending its document again throws `DeletedLessonError`.
 */
export interface LessonRepository {
  /** The account's newest published revision, or null when it has published nothing. */
  featured(accountId: string): Promise<Lesson | null>;
  /** Throws `TooManyLessonsError` when the account has `MAX_LESSONS`, and `LessonsFullError` past `MAX_LESSON_STORAGE`, as `createRevision` does. */
  createLesson(
    accountId: string,
    resolved: ResolvedLesson,
    agent?: string | null,
  ): Promise<StoredRevision>;
  /**
   * With `base`, the revision the caller started from, a lesson that has a newer one is left alone,
   * and the content of an earlier revision becomes the newest again. Without it a document the
   * account sent before answers with the revision it already is. `agent` is who sends it, by name.
   */
  createRevision(
    accountId: string,
    lessonId: string,
    resolved: ResolvedLesson,
    base?: string,
    agent?: string | null,
  ): Promise<StoredRevision>;
  /** Make an earlier revision's content the newest again. Null when it already is, or is not on the shelf. */
  bringBack(
    accountId: string,
    lessonId: string,
    revisionId: string,
  ): Promise<StoredRevision | null>;
  /** The account's newest revision with this content, in whichever lesson. */
  findByFingerprint(
    accountId: string,
    fingerprint: string,
  ): Promise<StoredRevision | null>;
  /** Those of the named lessons that the account owns, as they are now. */
  standing(accountId: string, lessonIds: string[]): Promise<LessonStanding[]>;
  getRevision(
    accountId: string,
    lessonId: string,
    revisionId: string,
  ): Promise<StoredRevision | null>;
  /** The newest revision of one lesson the account owns, or null when it owns no such lesson. */
  latestRevision(
    accountId: string,
    lessonId: string,
  ): Promise<StoredRevision | null>;
  listMine(accountId: string): Promise<RevisionListing[]>;
  /** Every lesson the account owns, newest revision first. */
  shelf(accountId: string): Promise<ShelfLesson[]>;
  /** The account's deleted lessons, the last one deleted first. */
  deletedLessons(accountId: string): Promise<DeletedLesson[]>;
  /** Whether this is a deleted lesson of the account. */
  isDeleted(accountId: string, lessonId: string): Promise<boolean>;
  /** Take one lesson off the shelf. False when it is not there: never the account's, or already deleted. */
  deleteLesson(
    accountId: string,
    lessonId: string,
    deletedBy: string | null,
  ): Promise<boolean>;
  /** Put deleted lessons back as they were. Returns how many of them the account owns. */
  restore(accountId: string, lessonIds: string[]): Promise<number>;
  /**
   * Put lessons away, or bring them back. Lessons the account does not own are skipped. Returns how
   * many it owns; naming a lesson already in that state changes nothing and still counts.
   */
  setArchived(
    accountId: string,
    lessonIds: string[],
    archived: boolean,
  ): Promise<number>;
  /**
   * Add and remove tags on lessons. Lessons the account does not own are skipped. Returns each owned
   * lesson with all the tags it now has; repeating a change is safe. The tags are normalized.
   */
  setTags(
    accountId: string,
    lessonIds: string[],
    change: TagChange,
  ): Promise<TaggedLesson[]>;
  /** Every tag the account uses, with how many of its lessons carry it, in order of name. */
  tags(accountId: string): Promise<TagCount[]>;
  /**
   * One revision the account may record progress on: any revision of a lesson it owns, a deleted one
   * included because a device may have been offline. Null for every other, another account's among them.
   */
  learnableRevision(
    accountId: string,
    revisionId: string,
  ): Promise<StoredRevision | null>;
  /** The newest revision of a lesson of the account, deleted or not. Null when it has no such lesson. */
  newestOf(accountId: string, lessonId: string): Promise<string | null>;
  /** What these revisions teach, those of deleted lessons too. */
  contents(
    accountId: string,
    revisionIds: string[],
  ): Promise<RevisionContent[]>;
}

/** What a shelf card says about a normalized lesson document, without its content. */
function outline(
  content: Pick<NormalizedLesson, "concepts" | "questions">,
): Pick<
  ShelfLesson,
  "conceptCount" | "conceptTitles" | "cardCount" | "questionCount"
> {
  return {
    conceptCount: content.concepts.length,
    conceptTitles: content.concepts.map((concept) => String(concept.title)),
    cardCount: content.concepts.reduce(
      (sum, concept) => sum + concept.cards.length,
      0,
    ),
    questionCount: content.questions.length,
  };
}

function shelfLesson(
  stored: StoredRevision,
  sameAsLatest: string[],
  archived: boolean,
  tags: string[],
): ShelfLesson {
  return {
    lessonId: stored.lessonId,
    title: String(stored.content.title),
    ...outline(stored.content),
    latestRevisionId: stored.revisionId,
    latestRevisionNumber: stored.revisionNumber,
    sameAsLatest,
    status: stored.status,
    updatedAt: stored.createdAt,
    archived,
    tags,
  };
}

/** What `content_json` holds: the lesson without the separately stored sources and provenance. */
type StoredContent = Omit<NormalizedLesson, "sources" | "provenance">;

function rowRevision(row: Row, sources: Source[] = []): StoredRevision {
  // Both columns are written by insert() below from a resolved lesson.
  const content = JSON.parse(String(row.content_json)) as StoredContent;
  const provenance = JSON.parse(
    String(row.provenance_json),
  ) as NormalizedLesson["provenance"];
  return {
    lessonId: String(row.lesson_id),
    revisionId: String(row.id),
    revisionNumber: Number(row.revision_number),
    status: String(row.status) as StoredRevision["status"],
    fingerprint: plainFingerprint(row.fingerprint),
    content: {
      ...content,
      sources,
      provenance,
      lessonId: String(row.lesson_id),
      revisionId: String(row.id),
    },
    createdAt: Number(row.created_at),
    agent: row.agent == null ? null : String(row.agent),
  };
}

/** A stored revision as the resolver first gave it, to store its content once more. */
function asResolved({ content, fingerprint }: StoredRevision): ResolvedLesson {
  const { lessonId: _lessonId, revisionId: _revisionId, ...document } = content;
  return {
    schemaVersion: 1,
    fingerprint,
    normalizedLesson: document as NormalizedLesson,
  };
}

export class TursoLessonRepository implements LessonRepository {
  constructor(private db: Client) {}

  async featured(accountId: string): Promise<Lesson | null> {
    const result = await this.db.execute({
      sql: "SELECT r.* FROM lesson_revisions r JOIN lessons l ON l.id = r.lesson_id WHERE l.owner_account_id = ? AND r.status = 'published' AND l.deleted_at IS NULL ORDER BY r.published_at DESC LIMIT 1",
      args: [accountId],
    });
    if (!result.rows.length) return null;
    return (await this.hydrate(result.rows[0])).content;
  }

  async createLesson(
    accountId: string,
    resolved: ResolvedLesson,
    agent: string | null = null,
  ): Promise<StoredRevision> {
    const duplicate = await this.findByFingerprint(
      accountId,
      resolved.fingerprint,
    );
    if (duplicate) return await this.live(accountId, duplicate);
    const lessonId = crypto.randomUUID();
    return await this.insert(accountId, lessonId, 1, resolved, agent, true);
  }

  async createRevision(
    accountId: string,
    lessonId: string,
    resolved: ResolvedLesson,
    base?: string,
    agent: string | null = null,
  ): Promise<StoredRevision> {
    const duplicate = await this.findByFingerprint(
      accountId,
      resolved.fingerprint,
    );
    // The same document again, unless it was replaced since and the caller means to bring it back.
    const again = duplicate?.lessonId === lessonId && base !== undefined;
    if (duplicate && !again) return await this.live(accountId, duplicate);
    const lesson = await this.db.execute({
      sql: "SELECT deleted_at FROM lessons WHERE id = ? AND owner_account_id = ?",
      args: [lessonId, accountId],
    });
    if (!lesson.rows.length) throw new NotFoundError("Lesson not found");
    if (lesson.rows[0].deleted_at != null) throw new DeletedLessonError();
    const newest = await this.newestRevision(lessonId);
    if (duplicate?.revisionId === newest.id) return duplicate;
    if (base && newest.id !== base) throw new StaleRevisionError(newest.id);
    try {
      return await this.insert(
        accountId,
        lessonId,
        newest.number + 1,
        resolved,
        agent,
        false,
        again,
      );
    } catch (error) {
      // Two updates can read the same newest revision. The table lets one of them take the number.
      const latest = await this.newestRevision(lessonId);
      if (latest.id !== newest.id) throw new StaleRevisionError(latest.id);
      throw error;
    }
  }

  /** A document the account sent before, unless its lesson was deleted. */
  private async live(
    accountId: string,
    stored: StoredRevision,
  ): Promise<StoredRevision> {
    if (await this.isDeleted(accountId, stored.lessonId)) {
      throw new DeletedLessonError();
    }
    return stored;
  }

  async bringBack(
    accountId: string,
    lessonId: string,
    revisionId: string,
  ): Promise<StoredRevision | null> {
    const [earlier, newest] = await Promise.all([
      this.getRevision(accountId, lessonId, revisionId),
      this.latestRevision(accountId, lessonId),
    ]);
    if (!earlier || !newest || earlier.fingerprint === newest.fingerprint) {
      return null;
    }
    return await this.createRevision(
      accountId,
      lessonId,
      asResolved(earlier),
      newest.revisionId,
    );
  }

  private async newestRevision(
    lessonId: string,
  ): Promise<{ id: string; number: number }> {
    const result = await this.db.execute({
      sql: "SELECT id, revision_number FROM lesson_revisions WHERE lesson_id = ? ORDER BY revision_number DESC LIMIT 1",
      args: [lessonId],
    });
    const row = result.rows[0];
    return { id: String(row.id), number: Number(row.revision_number) };
  }

  async standing(
    accountId: string,
    lessonIds: string[],
  ): Promise<LessonStanding[]> {
    const places = lessonIds.map(() => "?").join(", ");
    const [result, tags] = await Promise.all([
      this.db.execute({
        sql: `SELECT l.id, (SELECT r.id FROM lesson_revisions r WHERE r.lesson_id = l.id ORDER BY r.revision_number DESC LIMIT 1) AS revision_id, EXISTS (SELECT 1 FROM archived_lessons a WHERE a.lesson_id = l.id AND a.account_id = l.owner_account_id) AS archived FROM lessons l WHERE l.owner_account_id = ? AND l.deleted_at IS NULL AND l.id IN (${places})`,
        args: [accountId, ...lessonIds],
      }),
      this.tagsByLesson(accountId),
    ]);
    return result.rows.map((row) => ({
      lessonId: String(row.id),
      revisionId: String(row.revision_id),
      archived: Number(row.archived) === 1,
      tags: tags.get(String(row.id)) ?? [],
    }));
  }

  async getRevision(
    accountId: string,
    lessonId: string,
    revisionId: string,
  ): Promise<StoredRevision | null> {
    const result = await this.db.execute({
      sql: "SELECT r.* FROM lesson_revisions r JOIN lessons l ON l.id = r.lesson_id WHERE r.id = ? AND r.lesson_id = ? AND l.owner_account_id = ? AND l.deleted_at IS NULL",
      args: [revisionId, lessonId, accountId],
    });
    return result.rows.length ? await this.hydrate(result.rows[0]) : null;
  }

  async latestRevision(
    accountId: string,
    lessonId: string,
  ): Promise<StoredRevision | null> {
    const result = await this.db.execute({
      sql: "SELECT r.* FROM lesson_revisions r JOIN lessons l ON l.id = r.lesson_id WHERE r.lesson_id = ? AND l.owner_account_id = ? AND l.deleted_at IS NULL ORDER BY r.revision_number DESC LIMIT 1",
      args: [lessonId, accountId],
    });
    return result.rows.length ? await this.hydrate(result.rows[0]) : null;
  }

  async shelf(accountId: string): Promise<ShelfLesson[]> {
    const shelved = await this.shelved(
      accountId,
      "l.deleted_at IS NULL",
      "r.created_at DESC, l.id",
    );
    return shelved.map(({ lesson }) => lesson);
  }

  async deletedLessons(accountId: string): Promise<DeletedLesson[]> {
    const shelved = await this.shelved(
      accountId,
      "l.deleted_at IS NOT NULL",
      "l.deleted_at DESC, l.id",
    );
    return shelved.map(({ lesson, row }) => ({
      ...lesson,
      deletedAt: Number(row.deleted_at),
      deletedBy: row.deleted_by == null ? null : String(row.deleted_by),
    }));
  }

  private async shelved(
    accountId: string,
    which: string,
    order: string,
  ): Promise<Array<{ lesson: ShelfLesson; row: Row }>> {
    const tagged = this.tagsByLesson(accountId);
    const result = await this.db.execute({
      sql: `SELECT l.id AS lesson_id, r.id AS revision_id, r.revision_number, r.status, r.instructional_title, r.content_json, r.created_at, a.archived_at, l.deleted_at, l.deleted_by, (SELECT json_group_array(s.id) FROM lesson_revisions s WHERE s.lesson_id = l.id AND s.id <> r.id AND ${plainSql("s.fingerprint")} = ${plainSql("r.fingerprint")}) AS same FROM lessons l JOIN lesson_revisions r ON r.lesson_id = l.id LEFT JOIN archived_lessons a ON a.lesson_id = l.id AND a.account_id = l.owner_account_id WHERE l.owner_account_id = ? AND ${which} AND r.revision_number = (SELECT MAX(revision_number) FROM lesson_revisions newest WHERE newest.lesson_id = l.id) ORDER BY ${order}`,
      args: [accountId],
    });
    const tags = await tagged;
    return result.rows.map((row) => ({
      row,
      lesson: {
        lessonId: String(row.lesson_id),
        title: String(row.instructional_title),
        ...outline(JSON.parse(String(row.content_json)) as StoredContent),
        latestRevisionId: String(row.revision_id),
        latestRevisionNumber: Number(row.revision_number),
        sameAsLatest: JSON.parse(String(row.same)) as string[],
        status: String(row.status) as StoredRevision["status"],
        updatedAt: Number(row.created_at),
        archived: row.archived_at != null,
        tags: tags.get(String(row.lesson_id)) ?? [],
      },
    }));
  }

  async isDeleted(accountId: string, lessonId: string): Promise<boolean> {
    const result = await this.db.execute({
      sql: "SELECT 1 FROM lessons WHERE id = ? AND owner_account_id = ? AND deleted_at IS NOT NULL",
      args: [lessonId, accountId],
    });
    return result.rows.length > 0;
  }

  async deleteLesson(
    accountId: string,
    lessonId: string,
    deletedBy: string | null,
  ): Promise<boolean> {
    const result = await this.db.execute({
      sql: "UPDATE lessons SET deleted_at = ?, deleted_by = ? WHERE id = ? AND owner_account_id = ? AND deleted_at IS NULL",
      args: [Date.now(), deletedBy, lessonId, accountId],
    });
    return result.rowsAffected > 0;
  }

  async restore(accountId: string, lessonIds: string[]): Promise<number> {
    const result = await this.db.execute({
      sql: `UPDATE lessons SET deleted_at = NULL, deleted_by = NULL WHERE owner_account_id = ? AND id IN (${lessonIds
        .map(() => "?")
        .join(", ")})`,
      args: [accountId, ...lessonIds],
    });
    return result.rowsAffected;
  }

  /** The tags of every lesson that has any, in order of name. */
  private async tagsByLesson(
    accountId: string,
  ): Promise<Map<string, string[]>> {
    const result = await this.db.execute({
      sql: "SELECT lesson_id, tag FROM lesson_tags WHERE account_id = ? ORDER BY tag",
      args: [accountId],
    });
    const byLesson = new Map<string, string[]>();
    for (const row of result.rows) {
      const lessonId = String(row.lesson_id);
      const tags = byLesson.get(lessonId);
      if (tags) tags.push(String(row.tag));
      else byLesson.set(lessonId, [String(row.tag)]);
    }
    return byLesson;
  }

  /** Those of the named lessons that are on the account's shelf. */
  private async owned(
    accountId: string,
    lessonIds: string[],
  ): Promise<string[]> {
    const result = await this.db.execute({
      sql: `SELECT id FROM lessons WHERE owner_account_id = ? AND deleted_at IS NULL AND id IN (${lessonIds
        .map(() => "?")
        .join(", ")})`,
      args: [accountId, ...lessonIds],
    });
    return result.rows.map((row) => String(row.id));
  }

  async setTags(
    accountId: string,
    lessonIds: string[],
    { add, remove }: TagChange,
  ): Promise<TaggedLesson[]> {
    const now = Date.now();
    const owned = await this.owned(accountId, lessonIds);
    if (!owned.length) return [];
    // One statement per tag, however many lessons it covers.
    const places = owned.map(() => "?").join(", ");
    await this.db.batch(
      [
        ...remove.map((tag) => ({
          sql: `DELETE FROM lesson_tags WHERE account_id = ? AND tag = ? AND lesson_id IN (${places})`,
          args: [accountId, tag, ...owned],
        })),
        ...add.map((tag) => ({
          sql: `INSERT OR IGNORE INTO lesson_tags(account_id, lesson_id, tag, created_at) SELECT owner_account_id, id, ?, ? FROM lessons WHERE owner_account_id = ? AND id IN (${places})`,
          args: [tag, now, accountId, ...owned],
        })),
      ],
      "immediate",
    );
    const tags = await this.tagsByLesson(accountId);
    return owned.map((lessonId) => ({
      lessonId,
      tags: tags.get(lessonId) ?? [],
    }));
  }

  async tags(accountId: string): Promise<TagCount[]> {
    const result = await this.db.execute({
      sql: "SELECT t.tag, COUNT(*) AS lessons FROM lesson_tags t JOIN lessons l ON l.id = t.lesson_id WHERE t.account_id = ? AND l.deleted_at IS NULL GROUP BY t.tag ORDER BY t.tag",
      args: [accountId],
    });
    return result.rows.map((row) => ({
      tag: String(row.tag),
      lessons: Number(row.lessons),
    }));
  }

  async setArchived(
    accountId: string,
    lessonIds: string[],
    archived: boolean,
  ): Promise<number> {
    const now = Date.now();
    const owned = await this.owned(accountId, lessonIds);
    if (!owned.length) return 0;
    await this.db.batch(
      owned.map((id) =>
        archived
          ? {
              sql: "INSERT OR IGNORE INTO archived_lessons(account_id, lesson_id, archived_at) VALUES (?, ?, ?)",
              args: [accountId, id, now],
            }
          : {
              sql: "DELETE FROM archived_lessons WHERE account_id = ? AND lesson_id = ?",
              args: [accountId, id],
            },
      ),
      "immediate",
    );
    return owned.length;
  }

  async learnableRevision(
    accountId: string,
    revisionId: string,
  ): Promise<StoredRevision | null> {
    const result = await this.db.execute({
      sql: "SELECT r.* FROM lesson_revisions r JOIN lessons l ON l.id = r.lesson_id WHERE r.id = ? AND l.owner_account_id = ?",
      args: [revisionId, accountId],
    });
    return result.rows.length ? await this.hydrate(result.rows[0]) : null;
  }

  async newestOf(accountId: string, lessonId: string): Promise<string | null> {
    const result = await this.db.execute({
      sql: "SELECT r.id FROM lesson_revisions r JOIN lessons l ON l.id = r.lesson_id WHERE r.lesson_id = ? AND l.owner_account_id = ? ORDER BY r.revision_number DESC LIMIT 1",
      args: [lessonId, accountId],
    });
    return result.rows.length ? String(result.rows[0].id) : null;
  }

  async contents(
    accountId: string,
    revisionIds: string[],
  ): Promise<RevisionContent[]> {
    if (!revisionIds.length) return [];
    const result = await this.db.execute({
      sql: `SELECT r.id, r.lesson_id, r.revision_number, r.content_json FROM lesson_revisions r JOIN lessons l ON l.id = r.lesson_id WHERE l.owner_account_id = ? AND r.id IN (${revisionIds
        .map(() => "?")
        .join(", ")})`,
      args: [accountId, ...revisionIds],
    });
    return result.rows.map((row) => ({
      lessonId: String(row.lesson_id),
      revisionId: String(row.id),
      revisionNumber: Number(row.revision_number),
      content: {
        ...(JSON.parse(String(row.content_json)) as StoredContent),
        revisionId: String(row.id),
      },
    }));
  }

  async listMine(accountId: string): Promise<RevisionListing[]> {
    const result = await this.db.execute({
      sql: "SELECT l.id AS lesson_id, r.id AS revision_id, r.revision_number, r.status, r.instructional_title, r.fingerprint, r.created_at FROM lessons l JOIN lesson_revisions r ON r.lesson_id = l.id WHERE l.owner_account_id = ? AND l.deleted_at IS NULL ORDER BY r.created_at DESC",
      args: [accountId],
    });
    return result.rows.map((row) => ({
      lessonId: String(row.lesson_id),
      revisionId: String(row.revision_id),
      revisionNumber: Number(row.revision_number),
      status: String(row.status),
      title: String(row.instructional_title),
      fingerprint: plainFingerprint(row.fingerprint),
      createdAt: Number(row.created_at),
    }));
  }

  async findByFingerprint(
    accountId: string,
    fingerprint: string,
  ): Promise<StoredRevision | null> {
    const result = await this.db.execute({
      // "$" follows "#", so the range holds this fingerprint's repeats and nothing else.
      sql: "SELECT * FROM lesson_revisions WHERE author_account_id = ? AND (fingerprint = ? OR (fingerprint > ? AND fingerprint < ?)) ORDER BY revision_number DESC LIMIT 1",
      args: [accountId, fingerprint, `${fingerprint}#`, `${fingerprint}$`],
    });
    return result.rows.length ? await this.hydrate(result.rows[0]) : null;
  }

  private async insert(
    accountId: string,
    lessonId: string,
    revisionNumber: number,
    resolved: ResolvedLesson,
    agent: string | null,
    newLesson: boolean,
    repeated = false,
  ): Promise<StoredRevision> {
    const revisionId = crypto.randomUUID();
    const now = Date.now();
    const normalized = resolved.normalizedLesson;
    const { sources, provenance, ...content } = normalized;
    const size = sizeOf(normalized);
    const statements: Array<
      string | { sql: string; args: Array<string | number | null> }
    > = [];
    if (newLesson) {
      statements.push({
        sql: "INSERT INTO lessons(id, owner_account_id, created_at) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM lessons WHERE owner_account_id = ?) < ?",
        args: [lessonId, accountId, now, accountId, MAX_LESSONS],
      });
    }
    statements.push({
      sql: `INSERT INTO lesson_revisions(id, lesson_id, author_account_id, revision_number, status, schema_version, fingerprint, instructional_title, assumed_knowledge, content_json, provenance_json, created_at, agent) SELECT ?, id, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ? FROM lessons WHERE id = ? AND ${STORED} + ? <= ?`,
      args: [
        revisionId,
        accountId,
        revisionNumber,
        resolved.schemaVersion,
        repeated
          ? repeatedFingerprint(resolved.fingerprint, revisionNumber)
          : resolved.fingerprint,
        String(content.title),
        String(content.assumedKnowledge),
        JSON.stringify(content),
        JSON.stringify(provenance),
        now,
        agent,
        lessonId,
        accountId,
        size,
        MAX_LESSON_STORAGE,
      ],
    });
    for (const [index, source] of sources.entries()) {
      statements.push({
        sql: "INSERT INTO lesson_sources(id, lesson_revision_id, source_order, type, title, locator, captured_text) SELECT ?, id, ?, ?, ?, ?, ? FROM lesson_revisions WHERE id = ?",
        args: [
          crypto.randomUUID(),
          index,
          String(source.type),
          String(source.title),
          String(source.locator),
          source.capturedText == null ? null : String(source.capturedText),
          revisionId,
        ],
      });
    }
    if (newLesson) {
      statements.push({
        sql: "DELETE FROM lessons WHERE id = ? AND NOT EXISTS (SELECT 1 FROM lesson_revisions WHERE lesson_id = ?)",
        args: [lessonId, lessonId],
      });
    }
    // Over a limit a statement adds nothing, and then the ones after it find nothing to add to. A new
    // lesson whose document does not fit goes again.
    const results = await this.db.batch(statements, "immediate");
    if (newLesson && !results[0].rowsAffected) {
      throw new TooManyLessonsError(MAX_LESSONS);
    }
    if (!results[newLesson ? 1 : 0].rowsAffected) {
      throw new LessonsFullError(MAX_LESSON_STORAGE);
    }
    return {
      lessonId,
      revisionId,
      revisionNumber,
      status: "draft",
      fingerprint: resolved.fingerprint,
      content: { ...content, sources, provenance, lessonId, revisionId },
      createdAt: now,
      agent,
    };
  }

  private async hydrate(row: Row): Promise<StoredRevision> {
    const result = await this.db.execute({
      sql: "SELECT type, title, locator, captured_text FROM lesson_sources WHERE lesson_revision_id = ? ORDER BY source_order",
      args: [String(row.id)],
    });
    const sources = result.rows.map((source) => ({
      type: String(source.type),
      title: String(source.title),
      locator: String(source.locator),
      capturedText:
        source.captured_text == null ? null : String(source.captured_text),
    }));
    return rowRevision(row, sources);
  }
}

/** The account that owns the bundled demo lesson in the database-free application. */
export const FIXTURE_OWNER_ID = "fixture-owner";

/**
 * In-memory lesson storage seeded with one published revision: the bundled demo fixture, owned by
 * the fixture account. Drafts created through the API live only for the life of the process. It
 * backs the database-free application that browser and server tests run against.
 */
export class FixtureLessonRepository
  implements LessonRepository, AccountMemory, LessonMemory
{
  private owners = new Map<string, string>();
  private revisions: StoredRevision[] = [];
  private archived = new Set<string>();
  private tagged = new Map<string, Set<string>>();
  private deleted = new Map<string, { at: number; by: string | null }>();
  private clock: () => number;

  constructor(
    lesson: Lesson,
    ownerAccountId = FIXTURE_OWNER_ID,
    clock: () => number = Date.now,
  ) {
    this.clock = clock;
    const { lessonId, revisionId } = lesson;
    this.owners.set(String(lessonId), ownerAccountId);
    this.revisions.push({
      lessonId: String(lessonId),
      revisionId: String(revisionId),
      revisionNumber: 1,
      status: "published",
      fingerprint: "sha256:fixture",
      content: lesson,
      createdAt: 0,
      agent: null,
    });
  }

  featured(accountId: string): Promise<Lesson | null> {
    const published = this.owned(accountId).filter(
      ({ status, lessonId }) =>
        status === "published" && !this.deleted.has(lessonId),
    );
    return Promise.resolve(published.at(-1)?.content ?? null);
  }

  createLesson(
    accountId: string,
    resolved: ResolvedLesson,
    agent: string | null = null,
  ): Promise<StoredRevision> {
    const duplicate = this.byFingerprint(accountId, resolved.fingerprint);
    if (duplicate) return this.live(duplicate);
    if (this.everyLesson(accountId).length >= MAX_LESSONS) {
      return Promise.reject(new TooManyLessonsError(MAX_LESSONS));
    }
    if (!this.fits(accountId, resolved)) {
      return Promise.reject(new LessonsFullError(MAX_LESSON_STORAGE));
    }
    const lessonId = crypto.randomUUID();
    this.owners.set(lessonId, accountId);
    return Promise.resolve(this.insert(lessonId, 1, resolved, agent));
  }

  createRevision(
    accountId: string,
    lessonId: string,
    resolved: ResolvedLesson,
    base?: string,
    agent: string | null = null,
  ): Promise<StoredRevision> {
    const duplicate = this.byFingerprint(accountId, resolved.fingerprint);
    const again = duplicate?.lessonId === lessonId && base !== undefined;
    if (duplicate && !again) return this.live(duplicate);
    if (this.owners.get(lessonId) !== accountId) {
      return Promise.reject(new NotFoundError("Lesson not found"));
    }
    if (this.deleted.has(lessonId)) {
      return Promise.reject(new DeletedLessonError());
    }
    const newest = this.newest(lessonId);
    if (duplicate && duplicate === newest) return Promise.resolve(duplicate);
    if (newest && base && newest.revisionId !== base) {
      return Promise.reject(new StaleRevisionError(newest.revisionId));
    }
    if (!this.fits(accountId, resolved)) {
      return Promise.reject(new LessonsFullError(MAX_LESSON_STORAGE));
    }
    return Promise.resolve(
      this.insert(lessonId, (newest?.revisionNumber ?? 0) + 1, resolved, agent),
    );
  }

  async bringBack(
    accountId: string,
    lessonId: string,
    revisionId: string,
  ): Promise<StoredRevision | null> {
    const earlier = await this.getRevision(accountId, lessonId, revisionId);
    const newest = await this.latestRevision(accountId, lessonId);
    if (!earlier || !newest || earlier.fingerprint === newest.fingerprint) {
      return null;
    }
    return await this.createRevision(
      accountId,
      lessonId,
      asResolved(earlier),
      newest.revisionId,
    );
  }

  findByFingerprint(
    accountId: string,
    fingerprint: string,
  ): Promise<StoredRevision | null> {
    return Promise.resolve(this.byFingerprint(accountId, fingerprint));
  }

  standing(accountId: string, lessonIds: string[]): Promise<LessonStanding[]> {
    return Promise.resolve(
      lessonIds
        .filter((id) => this.shelves(accountId, id))
        .map((lessonId) => ({
          lessonId,
          revisionId: this.newest(lessonId)!.revisionId,
          archived: this.archived.has(lessonId),
          tags: this.tagsOf(lessonId),
        })),
    );
  }

  getRevision(
    accountId: string,
    lessonId: string,
    revisionId: string,
  ): Promise<StoredRevision | null> {
    if (!this.shelves(accountId, lessonId)) return Promise.resolve(null);
    return Promise.resolve(
      this.revisions.find(
        (revision) =>
          revision.lessonId === lessonId && revision.revisionId === revisionId,
      ) ?? null,
    );
  }

  latestRevision(
    accountId: string,
    lessonId: string,
  ): Promise<StoredRevision | null> {
    if (!this.shelves(accountId, lessonId)) return Promise.resolve(null);
    return Promise.resolve(this.newest(lessonId));
  }

  listMine(accountId: string): Promise<RevisionListing[]> {
    return Promise.resolve(
      this.owned(accountId)
        .filter(({ lessonId }) => !this.deleted.has(lessonId))
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(
          ({
            lessonId,
            revisionId,
            revisionNumber,
            status,
            content,
            fingerprint,
            createdAt,
          }) => ({
            lessonId,
            revisionId,
            revisionNumber,
            status,
            title: String(content.title),
            fingerprint,
            createdAt,
          }),
        ),
    );
  }

  private fits(accountId: string, resolved: ResolvedLesson): boolean {
    const stored = this.owned(accountId).reduce(
      (sum, { content }) => sum + sizeOf(content),
      0,
    );
    return stored + sizeOf(resolved.normalizedLesson) <= MAX_LESSON_STORAGE;
  }

  /** Whether a lesson is on this account's shelf. */
  private shelves(accountId: string, lessonId: string): boolean {
    return (
      this.owners.get(lessonId) === accountId && !this.deleted.has(lessonId)
    );
  }

  private live(stored: StoredRevision): Promise<StoredRevision> {
    return this.deleted.has(stored.lessonId)
      ? Promise.reject(new DeletedLessonError())
      : Promise.resolve(stored);
  }

  /** Every lesson the account owns, deleted ones included. */
  private everyLesson(accountId: string): ShelfLesson[] {
    const lessonIds = [
      ...new Set(this.owned(accountId).map((revision) => revision.lessonId)),
    ];
    return lessonIds.map((lessonId) =>
      shelfLesson(
        this.newest(lessonId)!,
        this.sameAsNewest(lessonId),
        this.archived.has(lessonId),
        this.tagsOf(lessonId),
      ),
    );
  }

  shelf(accountId: string): Promise<ShelfLesson[]> {
    return Promise.resolve(
      this.everyLesson(accountId)
        .filter(({ lessonId }) => !this.deleted.has(lessonId))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    );
  }

  deletedLessons(accountId: string): Promise<DeletedLesson[]> {
    return Promise.resolve(
      this.everyLesson(accountId)
        .flatMap((lesson) => {
          const gone = this.deleted.get(lesson.lessonId);
          return gone
            ? [{ ...lesson, deletedAt: gone.at, deletedBy: gone.by }]
            : [];
        })
        .sort((a, b) => b.deletedAt - a.deletedAt),
    );
  }

  isDeleted(accountId: string, lessonId: string): Promise<boolean> {
    return Promise.resolve(
      this.owners.get(lessonId) === accountId && this.deleted.has(lessonId),
    );
  }

  deleteLesson(
    accountId: string,
    lessonId: string,
    deletedBy: string | null,
  ): Promise<boolean> {
    if (!this.shelves(accountId, lessonId)) return Promise.resolve(false);
    this.deleted.set(lessonId, { at: this.clock(), by: deletedBy });
    return Promise.resolve(true);
  }

  restore(accountId: string, lessonIds: string[]): Promise<number> {
    const owned = lessonIds.filter((id) => this.owners.get(id) === accountId);
    for (const id of owned) this.deleted.delete(id);
    return Promise.resolve(owned.length);
  }

  setArchived(
    accountId: string,
    lessonIds: string[],
    archived: boolean,
  ): Promise<number> {
    const owned = lessonIds.filter((id) => this.shelves(accountId, id));
    for (const id of owned) {
      if (archived) this.archived.add(id);
      else this.archived.delete(id);
    }
    return Promise.resolve(owned.length);
  }

  private tagsOf(lessonId: string): string[] {
    return [...(this.tagged.get(lessonId) ?? [])].sort();
  }

  setTags(
    accountId: string,
    lessonIds: string[],
    { add, remove }: TagChange,
  ): Promise<TaggedLesson[]> {
    const owned = lessonIds.filter((id) => this.shelves(accountId, id));
    return Promise.resolve(
      owned.map((lessonId) => {
        const tags = this.tagged.get(lessonId) ?? new Set();
        for (const tag of remove) tags.delete(tag);
        for (const tag of add) tags.add(tag);
        this.tagged.set(lessonId, tags);
        return { lessonId, tags: this.tagsOf(lessonId) };
      }),
    );
  }

  tags(accountId: string): Promise<TagCount[]> {
    const counts = new Map<string, number>();
    for (const [lessonId, tags] of this.tagged) {
      if (!this.shelves(accountId, lessonId)) continue;
      for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return Promise.resolve(
      [...counts]
        .map(([tag, lessons]) => ({ tag, lessons }))
        .sort((a, b) => (a.tag < b.tag ? -1 : 1)),
    );
  }

  learnableRevision(
    accountId: string,
    revisionId: string,
  ): Promise<StoredRevision | null> {
    return Promise.resolve(
      this.owned(accountId).find(
        (revision) => revision.revisionId === revisionId,
      ) ?? null,
    );
  }

  newestOf(accountId: string, lessonId: string): Promise<string | null> {
    return Promise.resolve(
      this.owners.get(lessonId) === accountId
        ? (this.newest(lessonId)?.revisionId ?? null)
        : null,
    );
  }

  contents(
    accountId: string,
    revisionIds: string[],
  ): Promise<RevisionContent[]> {
    return Promise.resolve(
      this.owned(accountId).filter(({ revisionId }) =>
        revisionIds.includes(revisionId),
      ),
    );
  }

  putAway(accountId: string, lessonId: string): string[] | null {
    if (this.owners.get(lessonId) !== accountId) return null;
    if (!this.archived.has(lessonId) && !this.deleted.has(lessonId))
      return null;
    return this.revisions
      .filter((revision) => revision.lessonId === lessonId)
      .map(({ revisionId }) => revisionId);
  }

  forgetLesson(_accountId: string, lessonId: string): void {
    this.owners.delete(lessonId);
    this.archived.delete(lessonId);
    this.tagged.delete(lessonId);
    this.deleted.delete(lessonId);
    this.revisions = this.revisions.filter(
      (revision) => revision.lessonId !== lessonId,
    );
  }

  forgetAccount(accountId: string): void {
    for (const { lessonId } of this.owned(accountId)) {
      this.owners.delete(lessonId);
      this.archived.delete(lessonId);
      this.tagged.delete(lessonId);
      this.deleted.delete(lessonId);
    }
    this.revisions = this.revisions.filter(({ lessonId }) =>
      this.owners.has(lessonId),
    );
  }

  private owned(accountId: string): StoredRevision[] {
    return this.revisions.filter(
      (revision) => this.owners.get(revision.lessonId) === accountId,
    );
  }

  private newest(lessonId: string): StoredRevision | null {
    const mine = this.revisions.filter(
      (revision) => revision.lessonId === lessonId,
    );
    return mine.sort((a, b) => b.revisionNumber - a.revisionNumber)[0] ?? null;
  }

  private sameAsNewest(lessonId: string): string[] {
    const newest = this.newest(lessonId)!;
    return this.revisions
      .filter(
        (one) =>
          one.lessonId === lessonId &&
          one !== newest &&
          one.fingerprint === newest.fingerprint,
      )
      .map(({ revisionId }) => revisionId);
  }

  private byFingerprint(
    accountId: string,
    fingerprint: string,
  ): StoredRevision | null {
    return (
      this.owned(accountId).findLast(
        (revision) => revision.fingerprint === fingerprint,
      ) ?? null
    );
  }

  private insert(
    lessonId: string,
    revisionNumber: number,
    resolved: ResolvedLesson,
    agent: string | null,
  ): StoredRevision {
    const revisionId = crypto.randomUUID();
    // Strictly increasing, so two drafts created in the same millisecond still order newest first.
    const createdAt = Math.max(
      this.clock(),
      (this.revisions.at(-1)?.createdAt ?? -1) + 1,
    );
    const stored: StoredRevision = {
      lessonId,
      revisionId,
      revisionNumber,
      status: "draft",
      fingerprint: resolved.fingerprint,
      content: { ...resolved.normalizedLesson, lessonId, revisionId },
      createdAt,
      agent,
    };
    this.revisions.push(stored);
    return stored;
  }
}
