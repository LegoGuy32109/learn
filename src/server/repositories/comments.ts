// The learner's comments and the replies to them. Every query names the account, and deleting a comment
// removes its thread for good.
import type { Client, Row } from "../db.ts";
import type {
  CommentReply,
  CommentRequest,
  ThreadMessage,
} from "../../shared/api/v1.d.ts";
import type { AccountMemory } from "./accounts.ts";
import type { LessonMemory } from "./erasures.ts";
import {
  LEARNERS_IN_THREAD,
  LEARNERS_REPLIES,
  MAX_COMMENTS,
  MAX_REPLIES,
  MAX_THREAD,
} from "../../shared/comments/comment.js";

/** Which comments to list. The times compare with the last change in the thread. */
export interface CommentQuery {
  since: number;
  until: number;
  surface: string | null;
  /** Only open threads whose last word is the learner's. */
  waiting: boolean;
  /** The last comment of the page before. */
  after: { changedAt: number; id: string } | null;
  limit: number;
}

export type SaveOutcome =
  { ok: true; comment: CommentReply } | { ok: false; reason: "taken" | "full" };

/** A reply as it is about to be stored. */
export interface ReplyDraft {
  id: string;
  body: string;
  /** The label and the name an agent wrote it with, or null for the learner. */
  by: { labelId: string; agent: string } | null;
  writtenAt: number;
  /** The last message the writer read, or null when they need not say. */
  after: string | null;
  /** Whether the thread is settled with it. Null opens the thread. */
  settled: Settled | null;
}

/** That a thread is settled: since when, and by which agent. The learner has no name here. */
export interface Settled {
  at: number;
  by: string | null;
}

/** `changed`: somebody wrote since. `thread` and `account`: there is no room for another reply. */
export type ReplyOutcome =
  | { ok: true; comment: CommentReply }
  | {
      ok: false;
      reason: "missing" | "changed" | "taken" | "thread" | "account";
    };

export interface CommentRepository {
  /** Null when the account has no such comment. */
  find(accountId: string, id: string): Promise<CommentReply | null>;
  /** Those of these comments that the account has. */
  named(accountId: string, ids: string[]): Promise<CommentReply[]>;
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
  /** Remove the comment with its thread. False when the account has no such comment. */
  remove(accountId: string, id: string): Promise<boolean>;
  /** Add a reply at the end. The learner's same ID again only replaces its text. */
  reply(
    accountId: string,
    commentId: string,
    draft: ReplyDraft,
  ): Promise<ReplyOutcome>;
  /** Replace the text of one of the learner's own replies. Null when it is not one in this thread. */
  editReply(
    accountId: string,
    commentId: string,
    replyId: string,
    body: string,
  ): Promise<CommentReply | null>;
  /** Remove any reply. Null when the account has no such comment; a reply that is not there is no error. */
  removeReply(
    accountId: string,
    commentId: string,
    replyId: string,
  ): Promise<CommentReply | null>;
  /**
   * Settle the thread, or open it with null. With `after` nothing happens when somebody wrote since,
   * and the answer is false.
   */
  settle(
    accountId: string,
    commentId: string,
    settled: Settled | null,
    after: string | null,
  ): Promise<boolean>;
  /** Record that the learner has seen the replies up to a time. */
  read(accountId: string, commentId: string, at: number): Promise<void>;
}

/** Whether and by whom a thread is settled now. */
export function standing({ settledAt, settledBy }: CommentReply) {
  return settledAt === null ? null : { at: settledAt, by: settledBy };
}

/** The ID an agent names as the last message it read. */
export function lastMessage(comment: CommentReply): string {
  return comment.replies.at(-1)?.id ?? comment.id;
}

/** How many replies there may be before this writer's next one. */
function room(by: ReplyDraft["by"]) {
  return by
    ? {
        thread: MAX_THREAD - LEARNERS_IN_THREAD,
        account: MAX_REPLIES - LEARNERS_REPLIES,
      }
    : { thread: MAX_THREAD, account: MAX_REPLIES };
}

function rowMessage(row: Row): ThreadMessage {
  const agent = row.label_id != null;
  return {
    id: String(row.id),
    from: agent ? "agent" : "learner",
    agent: agent ? String(row.agent) : null,
    label: agent ? String(row.label_name) : null,
    body: String(row.body),
    writtenAt: Number(row.written_at),
    changedAt: Number(row.changed_at),
  };
}

function rowComment(row: Row, replies: ThreadMessage[] = []): CommentReply {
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
    replies,
    settledAt: row.settled_at == null ? null : Number(row.settled_at),
    settledBy: row.settled_by == null ? null : String(row.settled_by),
    readAt: row.read_at == null ? null : Number(row.read_at),
  };
}

/** The ID of a thread's last message, over the comment `c`. */
const LAST =
  "COALESCE((SELECT r.id FROM comment_replies r WHERE r.account_id = c.account_id AND r.comment_id = c.id ORDER BY r.position DESC LIMIT 1), c.id)";
const WAITING =
  "c.settled_at IS NULL AND (SELECT r.label_id FROM comment_replies r WHERE r.account_id = c.account_id AND r.comment_id = c.id ORDER BY r.position DESC LIMIT 1) IS NULL";

export class TursoCommentRepository implements CommentRepository {
  constructor(
    private db: Client,
    private clock: () => number = Date.now,
  ) {}

  async list(
    accountId: string,
    { since, until, surface, waiting, after, limit }: CommentQuery,
  ): Promise<CommentReply[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM comments c WHERE account_id = ? AND changed_at >= ? AND changed_at < ?${
        surface === null ? "" : " AND surface = ?"
      }${waiting ? ` AND ${WAITING}` : ""}${after ? " AND (changed_at, id) > (?, ?)" : ""} ORDER BY changed_at, id LIMIT ?`,
      args: [
        accountId,
        since,
        until,
        ...(surface === null ? [] : [surface]),
        ...(after ? [after.changedAt, after.id] : []),
        limit,
      ],
    });
    return await this.withThreads(accountId, result.rows);
  }

  private async withThreads(
    accountId: string,
    rows: Row[],
  ): Promise<CommentReply[]> {
    const threads = await this.threads(
      accountId,
      rows.map(({ id }) => String(id)),
    );
    return rows.map((row) => rowComment(row, threads.get(String(row.id))));
  }

  /** The replies to these comments, by comment. */
  private async threads(
    accountId: string,
    commentIds: string[],
  ): Promise<Map<string, ThreadMessage[]>> {
    const threads = new Map<string, ThreadMessage[]>();
    if (!commentIds.length) return threads;
    const result = await this.db.execute({
      sql: "SELECT r.*, l.name AS label_name FROM comment_replies r LEFT JOIN agent_labels l ON l.id = r.label_id WHERE r.account_id = ? AND r.comment_id IN (SELECT value FROM json_each(?)) ORDER BY r.comment_id, r.position",
      args: [accountId, JSON.stringify(commentIds)],
    });
    for (const row of result.rows) {
      const commentId = String(row.comment_id);
      const thread = threads.get(commentId);
      if (thread) thread.push(rowMessage(row));
      else threads.set(commentId, [rowMessage(row)]);
    }
    return threads;
  }

  async named(accountId: string, ids: string[]): Promise<CommentReply[]> {
    if (!ids.length) return [];
    const result = await this.db.execute({
      sql: "SELECT * FROM comments WHERE account_id = ? AND id IN (SELECT value FROM json_each(?))",
      args: [accountId, JSON.stringify(ids)],
    });
    return await this.withThreads(accountId, result.rows);
  }

  async find(accountId: string, id: string): Promise<CommentReply | null> {
    return (await this.named(accountId, [id])).at(0) ?? null;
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
    const results = await this.db.batch(
      [
        "UPDATE agent_changes SET subject_id = NULL, before_json = '{}' WHERE subject_id = ? AND account_id = ?",
        "DELETE FROM comment_replies WHERE comment_id = ? AND account_id = ?",
        "DELETE FROM comments WHERE id = ? AND account_id = ?",
      ].map((sql) => ({ sql, args: [id, accountId] })),
      "immediate",
    );
    return results[2].rowsAffected > 0;
  }

  async reply(
    accountId: string,
    commentId: string,
    { id, body, by, writtenAt, after, settled }: ReplyDraft,
  ): Promise<ReplyOutcome> {
    if (!by) {
      const edited = await this.editReply(accountId, commentId, id, body);
      if (edited) return { ok: true, comment: edited };
    }
    const now = this.clock();
    const most = room(by);
    // The insert checks and the update follows it in one transaction, so of two agents that read the
    // same thread only the first gets its reply in.
    const [added] = await this.db.batch(
      [
        {
          sql: `INSERT INTO comment_replies(id, account_id, comment_id, position, body, label_id, agent, written_at, changed_at)
            SELECT ?1, c.account_id, c.id, (SELECT COALESCE(MAX(r.position), 0) + 1 FROM comment_replies r WHERE r.account_id = c.account_id AND r.comment_id = c.id), ?4, ?5, ?6, ?7, ?8
            FROM comments c WHERE c.id = ?3 AND c.account_id = ?2
              AND NOT EXISTS (SELECT 1 FROM comment_replies r WHERE r.id = ?1)
              AND (?9 IS NULL OR ?9 = ${LAST})
              AND (SELECT COUNT(*) FROM comment_replies r WHERE r.account_id = ?2 AND r.comment_id = ?3) < ?10
              AND (SELECT COUNT(*) FROM comment_replies r WHERE r.account_id = ?2) < ?11`,
          args: [
            id,
            accountId,
            commentId,
            body,
            by?.labelId ?? null,
            by?.agent ?? null,
            Math.min(writtenAt, now),
            now,
            after,
            most.thread,
            most.account,
          ],
        },
        {
          sql: "UPDATE comments SET changed_at = ?1, settled_at = ?2, settled_by = ?3 WHERE id = ?4 AND account_id = ?5 AND EXISTS (SELECT 1 FROM comment_replies r WHERE r.id = ?6 AND r.comment_id = ?4 AND r.changed_at = ?1)",
          args: [
            now,
            settled?.at ?? null,
            settled?.by ?? null,
            commentId,
            accountId,
            id,
          ],
        },
      ],
      "immediate",
    );
    const comment = await this.find(accountId, commentId);
    if (!comment) return { ok: false, reason: "missing" };
    if (added.rowsAffected) return { ok: true, comment };
    const taken = await this.db.execute({
      sql: "SELECT 1 FROM comment_replies WHERE id = ?",
      args: [id],
    });
    if (taken.rows.length) return { ok: false, reason: "taken" };
    if (after !== null && after !== lastMessage(comment)) {
      return { ok: false, reason: "changed" };
    }
    return {
      ok: false,
      reason: comment.replies.length >= most.thread ? "thread" : "account",
    };
  }

  /** Record that the thread changed. */
  private touch(accountId: string, commentId: string, now: number) {
    return {
      sql: "UPDATE comments SET changed_at = ? WHERE id = ? AND account_id = ?",
      args: [now, commentId, accountId],
    };
  }

  async editReply(
    accountId: string,
    commentId: string,
    replyId: string,
    body: string,
  ): Promise<CommentReply | null> {
    const found = await this.find(accountId, commentId);
    const reply = found?.replies.find(({ id }) => id === replyId);
    if (reply?.from !== "learner") return null;
    if (reply.body === body) return found;
    const now = this.clock();
    await this.db.batch(
      [
        {
          sql: "UPDATE comment_replies SET body = ?, changed_at = ? WHERE id = ? AND account_id = ? AND label_id IS NULL",
          args: [body, now, replyId, accountId],
        },
        this.touch(accountId, commentId, now),
      ],
      "immediate",
    );
    return await this.find(accountId, commentId);
  }

  async removeReply(
    accountId: string,
    commentId: string,
    replyId: string,
  ): Promise<CommentReply | null> {
    const found = await this.find(accountId, commentId);
    if (!found?.replies.some(({ id }) => id === replyId)) return found;
    await this.db.batch(
      [
        {
          sql: "DELETE FROM comment_replies WHERE id = ? AND comment_id = ? AND account_id = ?",
          args: [replyId, commentId, accountId],
        },
        this.touch(accountId, commentId, this.clock()),
      ],
      "immediate",
    );
    return await this.find(accountId, commentId);
  }

  async settle(
    accountId: string,
    commentId: string,
    settled: Settled | null,
    after: string | null,
  ): Promise<boolean> {
    const result = await this.db.execute({
      sql: `UPDATE comments AS c SET changed_at = ?1, settled_at = ?2, settled_by = ?3 WHERE c.id = ?4 AND c.account_id = ?5 AND (?6 IS NULL OR ?6 = ${LAST})`,
      args: [
        this.clock(),
        settled?.at ?? null,
        settled?.by ?? null,
        commentId,
        accountId,
        after,
      ],
    });
    return result.rowsAffected > 0;
  }

  async read(accountId: string, commentId: string, at: number): Promise<void> {
    await this.db.execute({
      sql: "UPDATE comments SET read_at = ?1 WHERE id = ?2 AND account_id = ?3 AND COALESCE(read_at, 0) < ?1",
      args: [Math.min(at, this.clock()), commentId, accountId],
    });
  }
}

/** The in-memory twin, for the database-free application. A parity test holds it to the SQL. */
export class MemoryCommentRepository
  implements CommentRepository, AccountMemory, LessonMemory
{
  private all = new Map<string, CommentReply & { accountId: string }>();

  constructor(
    /** What the change log knows of labels, and has to forget of comments. */
    private agents: {
      labelName(id: string): string | null;
      forgetSubject(id: string): void;
    },
    private clock: () => number = Date.now,
  ) {}

  private drop(id: string): boolean {
    this.agents.forgetSubject(id);
    return this.all.delete(id);
  }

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
        this.drop(id);
    }
  }

  private mine(accountId: string, id: string) {
    const found = this.all.get(id);
    return found?.accountId === accountId ? found : null;
  }

  private shown(accountId: string, id: string): CommentReply | null {
    const found = this.mine(accountId, id);
    if (!found) return null;
    const { accountId: _accountId, ...comment } = found;
    return {
      ...comment,
      replies: comment.replies.map((reply) => ({ ...reply })),
    };
  }

  find(accountId: string, id: string): Promise<CommentReply | null> {
    return Promise.resolve(this.shown(accountId, id));
  }

  named(accountId: string, ids: string[]): Promise<CommentReply[]> {
    return Promise.resolve(
      ids.flatMap((id) => this.shown(accountId, id) ?? []),
    );
  }

  list(
    accountId: string,
    { since, until, surface, waiting, after, limit }: CommentQuery,
  ): Promise<CommentReply[]> {
    const order = (a: { changedAt: number; id: string }, b: typeof a) =>
      a.changedAt - b.changedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return Promise.resolve(
      [...this.all.keys()]
        .flatMap((id) => this.shown(accountId, id) ?? [])
        .filter(
          (comment) =>
            comment.changedAt >= since &&
            comment.changedAt < until &&
            (surface === null || comment.surface === surface) &&
            (!waiting ||
              (comment.settledAt === null &&
                comment.replies.at(-1)?.from !== "agent")) &&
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
      replies: [],
      settledAt: null,
      settledBy: null,
      readAt: null,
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
    return Promise.resolve(this.shown(accountId, id));
  }

  remove(accountId: string, id: string): Promise<boolean> {
    return Promise.resolve(this.mine(accountId, id) !== null && this.drop(id));
  }

  async reply(
    accountId: string,
    commentId: string,
    { id, body, by, writtenAt, after, settled }: ReplyDraft,
  ): Promise<ReplyOutcome> {
    if (!by) {
      const edited = await this.editReply(accountId, commentId, id, body);
      if (edited) return { ok: true, comment: edited };
    }
    const thread = this.mine(accountId, commentId);
    if (!thread) return { ok: false, reason: "missing" };
    const everyone = [...this.all.values()];
    if (everyone.some(({ replies }) => replies.some((one) => one.id === id))) {
      return { ok: false, reason: "taken" };
    }
    if (after !== null && after !== lastMessage(thread)) {
      return { ok: false, reason: "changed" };
    }
    const most = room(by);
    if (thread.replies.length >= most.thread) {
      return { ok: false, reason: "thread" };
    }
    const stored = everyone
      .filter((one) => one.accountId === accountId)
      .reduce((sum, { replies }) => sum + replies.length, 0);
    if (stored >= most.account) return { ok: false, reason: "account" };
    const now = this.clock();
    thread.replies.push({
      id,
      from: by ? "agent" : "learner",
      agent: by?.agent ?? null,
      label: by ? this.agents.labelName(by.labelId) : null,
      body,
      writtenAt: Math.min(writtenAt, now),
      changedAt: now,
    });
    thread.changedAt = now;
    thread.settledAt = settled?.at ?? null;
    thread.settledBy = settled?.by ?? null;
    return { ok: true, comment: this.shown(accountId, commentId)! };
  }

  editReply(
    accountId: string,
    commentId: string,
    replyId: string,
    body: string,
  ): Promise<CommentReply | null> {
    const thread = this.mine(accountId, commentId);
    const reply = thread?.replies.find(({ id }) => id === replyId);
    if (!thread || reply?.from !== "learner") return Promise.resolve(null);
    if (reply.body !== body) {
      reply.body = body;
      reply.changedAt = thread.changedAt = this.clock();
    }
    return this.find(accountId, commentId);
  }

  removeReply(
    accountId: string,
    commentId: string,
    replyId: string,
  ): Promise<CommentReply | null> {
    const thread = this.mine(accountId, commentId);
    const at = thread?.replies.findIndex(({ id }) => id === replyId) ?? -1;
    if (thread && at >= 0) {
      thread.replies.splice(at, 1);
      thread.changedAt = this.clock();
    }
    return this.find(accountId, commentId);
  }

  settle(
    accountId: string,
    commentId: string,
    settled: Settled | null,
    after: string | null,
  ): Promise<boolean> {
    const thread = this.mine(accountId, commentId);
    if (!thread || (after !== null && after !== lastMessage(thread))) {
      return Promise.resolve(false);
    }
    thread.changedAt = this.clock();
    thread.settledAt = settled?.at ?? null;
    thread.settledBy = settled?.by ?? null;
    return Promise.resolve(true);
  }

  read(accountId: string, commentId: string, at: number): Promise<void> {
    const thread = this.mine(accountId, commentId);
    const seen = Math.min(at, this.clock());
    if (thread && (thread.readAt ?? 0) < seen) thread.readAt = seen;
    return Promise.resolve();
  }
}
