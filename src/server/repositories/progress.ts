// Progress storage: the idempotent union of one account's learning and navigation events, and the
// progress stream that pins each Lesson to a revision and epoch. Values are domain-shaped; row shapes
// stay inside this file. The Turso adapter is used by server.ts; the memory adapter backs the
// database-free application that browser and server tests run against.
//
// No projection is stored here. The checkpoint and progress are rebuilt from the streams by the
// shared reducers on every read, so a stored projection can never be the only source of truth.
import { reduceProgress } from "../../shared/learning/progress.js";
import type { Client } from "../db.ts";
import type { AccountMemory } from "./accounts.ts";
import type { LessonMemory } from "./erasures.ts";
import {
  LEARNING_STREAM,
  type StreamName,
  type SyncEvent,
} from "../progress/validation.ts";

/** The account's position on one Lesson: which revision it is learning and under which epoch. */
export interface ProgressStream {
  lessonId: string;
  lessonRevisionId: string;
  epoch: number;
  updatedAt: number;
}

/** The revision and epoch a push or pull is scoped to. */
export interface StreamScope {
  lessonId: string;
  lessonRevisionId: string;
  epoch: number;
}

/** One stored event with the server's arrival order and clock. */
export interface StoredSyncEvent {
  seq: number;
  receivedAt: number;
  event: SyncEvent;
}

export type PushOutcome =
  | { ok: true; accepted: number; duplicates: number; stream: ProgressStream }
  | { ok: false; reason: "stale_epoch"; stream: ProgressStream }
  /** The lesson or the account has as many events as it can store. */
  | { ok: false; reason: "full" };

/** How far the account got on one Lesson: its stream, and what its learning events add up to. */
export interface ProgressSummary extends StreamScope {
  /** Any learning event exists under the stream's revision and epoch. */
  started: boolean;
  /** Distinct Cards seen, and distinct Concepts whose Wrap-up Question was answered correctly. */
  cardsSeen: number;
  conceptsLearned: number;
  lastActivityAt: number | null;
}

export interface ProgressRepository {
  /** One summary per Lesson the account has a stream for. The counting rules are reduceProgress's. */
  summaries(accountId: string): Promise<ProgressSummary[]>;
  /** The account's stream for one Lesson, or null before its first push. */
  stream(accountId: string, lessonId: string): Promise<ProgressStream | null>;
  /**
   * Store the union of `events` under `scope`. A push at a higher epoch than the stream advances the
   * stream; a push at a lower epoch is refused and stores nothing. Events already stored count as
   * duplicates and are not stored again. An empty batch still advances the stream.
   */
  push(
    accountId: string,
    stream: StreamName,
    scope: StreamScope,
    events: SyncEvent[],
    receivedAt: number,
  ): Promise<PushOutcome>;
  /** Events after `afterSeq` in arrival order, at most `limit` of them, and whether more follow. */
  pull(
    accountId: string,
    stream: StreamName,
    scope: Omit<StreamScope, "lessonId">,
    afterSeq: number,
    limit: number,
  ): Promise<{ events: StoredSyncEvent[]; hasMore: boolean }>;
  /** Every event in the scope, in arrival order, for rebuilding a projection. */
  all(
    accountId: string,
    stream: StreamName,
    scope: Omit<StreamScope, "lessonId">,
  ): Promise<StoredSyncEvent[]>;
}

/** What one account can store as progress. A lesson read from start to end takes about 100 events and 60 KB. */
export const MAX_LESSON_EVENTS = 10_000;
export const MAX_ACCOUNT_EVENTS = 50_000;
export const MAX_PROGRESS_BYTES = 25_000_000;
/** What a row takes besides its payload, in round numbers. Migration 012 counts with the same. */
const ROW_BYTES = 200;

/** The events with the payload that is stored for each, and what they add to the counts. */
function weighed(events: SyncEvent[]) {
  const rows = events.map((event) => {
    const payload = JSON.stringify(payloadOf(event));
    return { event, payload, bytes: payload.length + ROW_BYTES };
  });
  return { rows, bytes: rows.reduce((sum, row) => sum + row.bytes, 0) };
}

const TABLES: Record<StreamName, string> = {
  learning: "progress_events",
  navigation: "navigation_events",
};

const ENVELOPE = ["id", "type", "lessonRevisionId", "epoch", "occurredAt"];

/** The fields of an event beyond its envelope, stored as one JSON document. */
function payloadOf(event: SyncEvent): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event)) {
    if (!ENVELOPE.includes(key)) payload[key] = value;
  }
  return payload;
}

function rowEvent(row: Record<string, unknown>): StoredSyncEvent {
  // Written by payloadOf above: the event's fields outside the envelope.
  const payload = JSON.parse(String(row.payload_json)) as Record<
    string,
    unknown
  >;
  return {
    seq: Number(row.seq),
    receivedAt: Number(row.received_at),
    event: {
      id: String(row.id),
      type: String(row.type),
      lessonRevisionId: String(row.lesson_revision_id),
      epoch: Number(row.epoch),
      occurredAt: String(row.occurred_at),
      ...payload,
    },
  };
}

function rowStream(row: Record<string, unknown>): ProgressStream {
  return {
    lessonId: String(row.lesson_id),
    lessonRevisionId: String(row.lesson_revision_id),
    epoch: Number(row.epoch),
    updatedAt: Number(row.updated_at),
  };
}

/**
 * The stream after a push at `scope`: unchanged when the push is at the current epoch, advanced when
 * it is newer, or null when the push is stale. A first push creates the stream.
 */
function advanced(
  existing: ProgressStream | null,
  scope: StreamScope,
  now: number,
): ProgressStream | null {
  if (!existing) {
    return {
      lessonId: scope.lessonId,
      lessonRevisionId: scope.lessonRevisionId,
      epoch: scope.epoch,
      updatedAt: now,
    };
  }
  if (scope.epoch < existing.epoch) return null;
  if (scope.epoch > existing.epoch) {
    return {
      ...existing,
      lessonRevisionId: scope.lessonRevisionId,
      epoch: scope.epoch,
      updatedAt: now,
    };
  }
  return existing;
}

export class TursoProgressRepository implements ProgressRepository {
  constructor(private db: Client) {}

  async summaries(accountId: string): Promise<ProgressSummary[]> {
    const result = await this.db.execute({
      sql: `SELECT s.lesson_id, s.lesson_revision_id, s.epoch,
          COUNT(e.seq) AS events,
          MAX(e.received_at) AS last_activity_at,
          COUNT(DISTINCT CASE WHEN e.type = 'card_seen' THEN json_extract(e.payload_json, '$.cardId') END) AS cards_seen,
          COUNT(DISTINCT CASE WHEN e.type = 'question_answered' AND json_extract(e.payload_json, '$.flowKind') = 'wrap_up' AND json_extract(e.payload_json, '$.correct') = 1 THEN json_extract(e.payload_json, '$.conceptId') END) AS concepts_learned
        FROM progress_streams s
        LEFT JOIN progress_events e ON e.account_id = s.account_id AND e.lesson_revision_id = s.lesson_revision_id AND e.epoch = s.epoch
        WHERE s.account_id = ?
        GROUP BY s.lesson_id, s.lesson_revision_id, s.epoch`,
      args: [accountId],
    });
    return result.rows.map((row) => ({
      lessonId: String(row.lesson_id),
      lessonRevisionId: String(row.lesson_revision_id),
      epoch: Number(row.epoch),
      started: Number(row.events) > 0,
      cardsSeen: Number(row.cards_seen),
      conceptsLearned: Number(row.concepts_learned),
      lastActivityAt:
        row.last_activity_at == null ? null : Number(row.last_activity_at),
    }));
  }

  async stream(
    accountId: string,
    lessonId: string,
  ): Promise<ProgressStream | null> {
    const result = await this.db.execute({
      sql: "SELECT * FROM progress_streams WHERE account_id = ? AND lesson_id = ?",
      args: [accountId, lessonId],
    });
    return result.rows.length
      ? rowStream(result.rows[0] as Record<string, unknown>)
      : null;
  }

  async push(
    accountId: string,
    stream: StreamName,
    scope: StreamScope,
    events: SyncEvent[],
    receivedAt: number,
  ): Promise<PushOutcome> {
    const existing = await this.stream(accountId, scope.lessonId);
    const next = advanced(existing, scope, receivedAt);
    if (!next) return { ok: false, reason: "stale_epoch", stream: existing! };
    const statements: Array<{
      sql: string;
      args: Array<string | number | null>;
    }> = [];
    if (!existing) {
      statements.push({
        // Not for a lesson that was deleted for good since the caller looked.
        sql: "INSERT INTO progress_streams(account_id, lesson_id, lesson_revision_id, epoch, updated_at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM lessons WHERE id = ?2)",
        args: [
          accountId,
          next.lessonId,
          next.lessonRevisionId,
          next.epoch,
          next.updatedAt,
        ],
      });
    } else if (next !== existing) {
      statements.push({
        sql: "UPDATE progress_streams SET lesson_revision_id = ?, epoch = ?, updated_at = ? WHERE account_id = ? AND lesson_id = ? AND epoch < ?",
        args: [
          next.lessonRevisionId,
          next.epoch,
          next.updatedAt,
          accountId,
          next.lessonId,
          next.epoch,
        ],
      });
    }
    const table = TABLES[stream];
    const { rows, bytes } = weighed(events);
    const pushId = crypto.randomUUID();
    // The counts go up first, if everything fits. The events then look for this push's name.
    if (rows.length) {
      statements.push({
        sql: `UPDATE progress_streams SET stored_events = stored_events + ?1, stored_bytes = stored_bytes + ?2, last_push = ?3
          WHERE account_id = ?4 AND lesson_id = ?5 AND stored_events + ?1 <= ?6
            AND (SELECT SUM(stored_events) FROM progress_streams WHERE account_id = ?4) + ?1 <= ?7
            AND (SELECT SUM(stored_bytes) FROM progress_streams WHERE account_id = ?4) + ?2 <= ?8`,
        args: [
          rows.length,
          bytes,
          pushId,
          accountId,
          scope.lessonId,
          MAX_LESSON_EVENTS,
          MAX_ACCOUNT_EVENTS,
          MAX_PROGRESS_BYTES,
        ],
      });
    }
    const first = statements.length;
    for (const { event, payload } of rows) {
      statements.push({
        sql: `INSERT OR IGNORE INTO ${table}(id, account_id, lesson_revision_id, epoch, type, payload_json, occurred_at, received_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? FROM progress_streams WHERE account_id = ? AND lesson_id = ? AND last_push = ?`,
        args: [
          event.id,
          accountId,
          scope.lessonRevisionId,
          scope.epoch,
          event.type,
          payload,
          event.occurredAt,
          receivedAt,
          accountId,
          scope.lessonId,
          pushId,
        ],
      });
    }
    if (!statements.length) {
      return { ok: true, accepted: 0, duplicates: 0, stream: next };
    }
    const results = await this.db.batch(statements, "write");
    if (rows.length && !results[first - 1].rowsAffected) {
      return { ok: false, reason: "full" };
    }
    // An event that was here already was counted once more. That is taken back.
    const again = rows.filter(
      (_, index) => !results[first + index].rowsAffected,
    );
    if (again.length) {
      await this.db.execute({
        sql: "UPDATE progress_streams SET stored_events = stored_events - ?, stored_bytes = stored_bytes - ? WHERE account_id = ? AND lesson_id = ?",
        args: [
          again.length,
          again.reduce((sum, row) => sum + row.bytes, 0),
          accountId,
          scope.lessonId,
        ],
      });
    }
    const accepted = events.length - again.length;
    return {
      ok: true,
      accepted,
      duplicates: events.length - accepted,
      stream: next,
    };
  }

  async pull(
    accountId: string,
    stream: StreamName,
    scope: Omit<StreamScope, "lessonId">,
    afterSeq: number,
    limit: number,
  ): Promise<{ events: StoredSyncEvent[]; hasMore: boolean }> {
    const result = await this.db.execute({
      sql: `SELECT * FROM ${
        TABLES[stream]
      } WHERE account_id = ? AND lesson_revision_id = ? AND epoch = ? AND seq > ? ORDER BY seq LIMIT ?`,
      args: [
        accountId,
        scope.lessonRevisionId,
        scope.epoch,
        afterSeq,
        limit + 1,
      ],
    });
    const events = result.rows.map((row) =>
      rowEvent(row as Record<string, unknown>),
    );
    return { events: events.slice(0, limit), hasMore: events.length > limit };
  }

  async all(
    accountId: string,
    stream: StreamName,
    scope: Omit<StreamScope, "lessonId">,
  ): Promise<StoredSyncEvent[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM ${
        TABLES[stream]
      } WHERE account_id = ? AND lesson_revision_id = ? AND epoch = ? ORDER BY seq`,
      args: [accountId, scope.lessonRevisionId, scope.epoch],
    });
    return result.rows.map((row) => rowEvent(row as Record<string, unknown>));
  }
}

/** In-memory adapter with the same semantics, for the database-free test application. */
export class MemoryProgressRepository
  implements ProgressRepository, AccountMemory, LessonMemory
{
  private streams = new Map<string, ProgressStream>();
  private tables: Record<
    StreamName,
    Array<StoredSyncEvent & { accountId: string; lessonId: string }>
  > = { learning: [], navigation: [] };
  private seq = 0;

  summaries(accountId: string): Promise<ProgressSummary[]> {
    const summaries: ProgressSummary[] = [];
    for (const [key, stream] of this.streams) {
      if (key !== `${accountId}/${stream.lessonId}`) continue;
      const rows = this.tables.learning.filter((row) =>
        this.inScope(row, accountId, stream),
      );
      const progress = reduceProgress(
        { concepts: [] },
        rows.map((row) => row.event),
      );
      summaries.push({
        lessonId: stream.lessonId,
        lessonRevisionId: stream.lessonRevisionId,
        epoch: stream.epoch,
        started: rows.length > 0,
        cardsSeen: progress.cardsSeen.size,
        conceptsLearned: progress.learnedConcepts.size,
        lastActivityAt: rows.at(-1)?.receivedAt ?? null,
      });
    }
    return Promise.resolve(summaries);
  }

  stream(accountId: string, lessonId: string): Promise<ProgressStream | null> {
    return Promise.resolve(
      this.streams.get(`${accountId}/${lessonId}`) ?? null,
    );
  }

  async push(
    accountId: string,
    stream: StreamName,
    scope: StreamScope,
    events: SyncEvent[],
    receivedAt: number,
  ): Promise<PushOutcome> {
    const existing = await this.stream(accountId, scope.lessonId);
    const next = advanced(existing, scope, receivedAt);
    if (!next) return { ok: false, reason: "stale_epoch", stream: existing! };
    this.streams.set(`${accountId}/${scope.lessonId}`, next);
    if (!this.fits(accountId, scope.lessonId, events)) {
      return { ok: false, reason: "full" };
    }
    const table = this.tables[stream];
    const known = new Set(
      table
        .filter((row) => this.inScope(row, accountId, scope))
        .map((row) => row.event.id),
    );
    let accepted = 0;
    for (const event of events) {
      if (known.has(event.id)) continue;
      known.add(event.id);
      this.seq += 1;
      table.push({
        seq: this.seq,
        receivedAt,
        accountId,
        lessonId: scope.lessonId,
        event: structuredClone(event),
      });
      accepted += 1;
    }
    return {
      ok: true,
      accepted,
      duplicates: events.length - accepted,
      stream: next,
    };
  }

  pull(
    accountId: string,
    stream: StreamName,
    scope: Omit<StreamScope, "lessonId">,
    afterSeq: number,
    limit: number,
  ): Promise<{ events: StoredSyncEvent[]; hasMore: boolean }> {
    const matching = this.tables[stream].filter(
      (row) => this.inScope(row, accountId, scope) && row.seq > afterSeq,
    );
    const events = matching
      .slice(0, limit)
      .map(({ accountId: _account, lessonId: _lesson, ...row }) =>
        structuredClone(row),
      );
    return Promise.resolve({ events, hasMore: matching.length > limit });
  }

  all(
    accountId: string,
    stream: StreamName,
    scope: Omit<StreamScope, "lessonId">,
  ): Promise<StoredSyncEvent[]> {
    return Promise.resolve(
      this.tables[stream]
        .filter((row) => this.inScope(row, accountId, scope))
        .map(({ accountId: _account, lessonId: _lesson, ...row }) =>
          structuredClone(row),
        ),
    );
  }

  forgetLesson(
    accountId: string,
    lessonId: string,
    revisionIds: string[],
  ): void {
    this.streams.delete(`${accountId}/${lessonId}`);
    const others = (row: StoredSyncEvent) =>
      !revisionIds.includes(row.event.lessonRevisionId);
    this.tables.learning = this.tables.learning.filter(others);
    this.tables.navigation = this.tables.navigation.filter(others);
  }

  forgetAccount(accountId: string): void {
    for (const key of this.streams.keys()) {
      if (key.startsWith(`${accountId}/`)) this.streams.delete(key);
    }
    const others = (row: { accountId: string }) => row.accountId !== accountId;
    this.tables.learning = this.tables.learning.filter(others);
    this.tables.navigation = this.tables.navigation.filter(others);
  }

  private fits(
    accountId: string,
    lessonId: string,
    events: SyncEvent[],
  ): boolean {
    if (!events.length) return true;
    const mine = [...this.tables.learning, ...this.tables.navigation].filter(
      (row) => row.accountId === accountId,
    );
    const lesson = mine.filter((row) => row.lessonId === lessonId).length;
    const { bytes } = weighed([...mine.map(({ event }) => event), ...events]);
    return (
      lesson + events.length <= MAX_LESSON_EVENTS &&
      mine.length + events.length <= MAX_ACCOUNT_EVENTS &&
      bytes <= MAX_PROGRESS_BYTES
    );
  }

  private inScope(
    row: StoredSyncEvent & { accountId: string },
    accountId: string,
    scope: Omit<StreamScope, "lessonId">,
  ): boolean {
    return (
      row.accountId === accountId &&
      row.event.lessonRevisionId === scope.lessonRevisionId &&
      row.event.epoch === scope.epoch
    );
  }
}

export { LEARNING_STREAM };
