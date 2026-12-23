// The learner's comments. Every query names the account, and deleting one removes it for good.
import type { Client, Row } from "../db.ts";
import type { CommentReply, CommentRequest } from "../../shared/api/v1.d.ts";
import type { AccountMemory } from "./accounts.ts";
import type { LessonMemory } from "./erasures.ts";
import { MAX_COMMENTS } from "../../shared/comments/comment.js";

/** Which comments to list. The times compare with when the server last got a new text. */
export interface CommentQuery {
  since: number;
  until: number;
  surface: string | null;
  /** The last comment of the page before. */
  after: { changedAt: number; id: string } | null;
  limit: number;
}

export type SaveOutcome =
  { ok: true; comment: CommentReply } | { ok: false; reason: "taken" | "full" };

export interface CommentRepository {
  /** Oldest change first. */
  list(accountId: string, query: CommentQuery): Promise<CommentReply[]>;
  /**
   * Store a comment the browser made. The same ID again only replaces the text, so a retry after a
   * lost reply is safe. `taken` when the ID is another account's.
   */
  save(accountId: string, comment: CommentRequest): Promise<SaveOutcome>;
  /** Null when the account has no such comment. */
  edit(
    accountId: string,
    id: string,
    body: string,
  ): Promise<CommentReply | null>;
  /** False when the account has no such comment. */
  remove(accountId: string, id: string): Promise<boolean>;
}

function rowComment(row: Row): CommentReply {
  return {
    id: String(row.id),
    body: String(row.body),
    surface: String(row.surface),
    path: String(row.path),
    place: String(row.place),
    quote: row.quote == null ? null : String(row.quote),
    context: JSON.parse(String(row.context_json)) as Record<string, unknown>,
    writtenAt: Number(row.written_at),
    changedAt: Number(row.changed_at),
  };
}

export class TursoCommentRepository implements CommentRepository {
  constructor(
    private db: Client,
    private clock: () => number = Date.now,
  ) {}

  async list(
    accountId: string,
    { since, until, surface, after, limit }: CommentQuery,
  ): Promise<CommentReply[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM comments WHERE account_id = ? AND changed_at >= ? AND changed_at < ?${
        surface === null ? "" : " AND surface = ?"
      }${after ? " AND (changed_at, id) > (?, ?)" : ""} ORDER BY changed_at, id LIMIT ?`,
      args: [
        accountId,
        since,
        until,
        ...(surface === null ? [] : [surface]),
        ...(after ? [after.changedAt, after.id] : []),
        limit,
      ],
    });
    return result.rows.map(rowComment);
  }

  private async find(
    accountId: string,
    id: string,
  ): Promise<CommentReply | null> {
    const result = await this.db.execute({
      sql: "SELECT * FROM comments WHERE id = ? AND account_id = ?",
      args: [id, accountId],
    });
    return result.rows.length ? rowComment(result.rows[0]) : null;
  }

  async save(accountId: string, comment: CommentRequest): Promise<SaveOutcome> {
    const now = this.clock();
    const found = await this.find(accountId, comment.id);
    if (found) {
      const edited = await this.edit(accountId, comment.id, comment.body);
      if (edited) return { ok: true, comment: edited };
    }
    const result = await this.db.execute({
      sql: "INSERT OR IGNORE INTO comments(id, account_id, body, surface, path, place, quote, context_json, written_at, changed_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM comments WHERE account_id = ?) < ?",
      args: [
        comment.id,
        accountId,
        comment.body,
        comment.surface,
        comment.path,
        comment.place,
        comment.quote,
        JSON.stringify(comment.context),
        Math.min(comment.writtenAt, now),
        now,
        accountId,
        MAX_COMMENTS,
      ],
    });
    const stored = await this.find(accountId, comment.id);
    if (stored) return { ok: true, comment: stored };
    const taken = await this.db.execute({
      sql: "SELECT 1 FROM comments WHERE id = ?",
      args: [comment.id],
    });
    return {
      ok: false,
      reason: !result.rowsAffected && taken.rows.length ? "taken" : "full",
    };
  }

  async edit(
    accountId: string,
    id: string,
    body: string,
  ): Promise<CommentReply | null> {
    // The same text again is not a change, so agents do not see the comment as new.
    await this.db.execute({
      sql: "UPDATE comments SET body = ?, changed_at = ? WHERE id = ? AND account_id = ? AND body <> ?",
      args: [body, this.clock(), id, accountId, body],
    });
    return await this.find(accountId, id);
  }

  async remove(accountId: string, id: string): Promise<boolean> {
    const result = await this.db.execute({
      sql: "DELETE FROM comments WHERE id = ? AND account_id = ?",
      args: [id, accountId],
    });
    return result.rowsAffected > 0;
  }
}

/** The in-memory twin, for the database-free application. A parity test holds it to the SQL. */
export class MemoryCommentRepository
  implements CommentRepository, AccountMemory, LessonMemory
{
  private all = new Map<string, CommentReply & { accountId: string }>();

  constructor(private clock: () => number = Date.now) {}

  forgetAccount(accountId: string): void {
    for (const [id, comment] of this.all) {
      if (comment.accountId === accountId) this.all.delete(id);
    }
  }

  forgetLesson(accountId: string, lessonId: string): void {
    for (const [id, comment] of this.all) {
      if (
        comment.accountId === accountId &&
        comment.context.lessonId === lessonId
      )
        this.all.delete(id);
    }
  }

  private find(accountId: string, id: string): CommentReply | null {
    const found = this.all.get(id);
    if (found?.accountId !== accountId) return null;
    const { accountId: _accountId, ...comment } = found;
    return comment;
  }

  list(
    accountId: string,
    { since, until, surface, after, limit }: CommentQuery,
  ): Promise<CommentReply[]> {
    const order = (a: { changedAt: number; id: string }, b: typeof a) =>
      a.changedAt - b.changedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return Promise.resolve(
      [...this.all.keys()]
        .flatMap((id) => this.find(accountId, id) ?? [])
        .filter(
          (comment) =>
            comment.changedAt >= since &&
            comment.changedAt < until &&
            (surface === null || comment.surface === surface) &&
            (!after || order(comment, after) > 0),
        )
        .sort(order)
        .slice(0, limit),
    );
  }

  async save(accountId: string, comment: CommentRequest): Promise<SaveOutcome> {
    const edited = await this.edit(accountId, comment.id, comment.body);
    if (edited) return { ok: true, comment: edited };
    if (this.all.has(comment.id)) return { ok: false, reason: "taken" };
    const mine = [...this.all.values()].filter(
      (one) => one.accountId === accountId,
    );
    if (mine.length >= MAX_COMMENTS) return { ok: false, reason: "full" };
    const now = this.clock();
    const stored = {
      ...comment,
      writtenAt: Math.min(comment.writtenAt, now),
      changedAt: now,
    };
    this.all.set(comment.id, { ...stored, accountId });
    return { ok: true, comment: stored };
  }

  edit(
    accountId: string,
    id: string,
    body: string,
  ): Promise<CommentReply | null> {
    const found = this.all.get(id);
    if (found?.accountId === accountId && found.body !== body) {
      found.body = body;
      found.changedAt = this.clock();
    }
    return Promise.resolve(this.find(accountId, id));
  }

  remove(accountId: string, id: string): Promise<boolean> {
    return Promise.resolve(
      this.find(accountId, id) !== null && this.all.delete(id),
    );
  }
}
