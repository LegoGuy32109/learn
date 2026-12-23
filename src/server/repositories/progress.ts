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

/** The events of one revision, or of every revision of a Lesson, under one epoch. */
export type Evidence = { epoch: number } & (
  { lessonRevisionId: string } | { lessonId: string }
);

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

/** What the learning events of one revision add up to. */
export interface RevisionSummary {
  revisionId: string;
  /** Distinct Cards seen, and distinct Concepts whose Wrap-up Question was answered correctly. */
  cardsSeen: number;
  conceptsLearned: number;
}

/** How far the account got on one Lesson: its stream, and each revision with learning events under its epoch. */
export interface ProgressSummary extends StreamScope {
  revisions: RevisionSummary[];
  lastActivityAt: number | null;
}

export interface ProgressRepository {
  /** One summary per Lesson the account has a stream for. The counting rules are reduceProgress's. */
  summaries(accountId: string): Promise<ProgressSummary[]>;
  /** The learning events of these Lessons, of every revision, each Lesson's under its stream's epoch. */
  evidence(
    accountId: string,
    lessonIds: string[],
  ): Promise<Map<string, SyncEvent[]>>;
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
    scope: Evidence,
    afterSeq: number,
    limit: number,
  ): Promise<{ events: StoredSyncEvent[]; hasMore: boolean }>;
  /** The answers to Questions received since a time, the last one first. */
  answers(
    accountId: string,
    since: number,
    limit: number,
  ): Promise<StoredSyncEvent[]>;
  /** Whether one of these is an answer the account gave to a Question. */
  answered(accountId: string, eventIds: string[]): Promise<boolean>;
  /** Every event in the scope, in arrival order, for rebuilding a projection. */
  all(
    accountId: string,
    stream: StreamName,
    scope: Evidence,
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

/** The condition that finds a scope's events, and what goes in its place. */
const scoped = (scope: Evidence) =>
  "lessonRevisionId" in scope
    ? "lesson_revision_id = ?"
    : "lesson_revision_id IN (SELECT id FROM lesson_revisions WHERE lesson_id = ?)";
const scopeId = (scope: Evidence) =>
  "lessonRevisionId" in scope ? scope.lessonRevisionId : scope.lessonId;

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
      sql: `SELECT s.lesson_id, s.lesson_revision_id, s.epoch, r.id AS revision_id,
          MAX(e.received_at) AS last_activity_at,
          COUNT(DISTINCT CASE WHEN e.type = 'card_seen' THEN json_extract(e.payload_json, '$.cardId') END) AS cards_seen,
          COUNT(DISTINCT CASE WHEN e.type = 'question_answered' AND json_extract(e.payload_json, '$.flowKind') = 'wrap_up' AND json_extract(e.payload_json, '$.correct') = 1 THEN json_extract(e.payload_json, '$.conceptId') END) AS concepts_learned,
          COUNT(e.seq) AS events
        FROM progress_streams s
        JOIN lesson_revisions r ON r.lesson_id = s.lesson_id
        LEFT JOIN progress_events e ON e.account_id = s.account_id AND e.lesson_revision_id = r.id AND e.epoch = s.epoch
        WHERE s.account_id = ?
        GROUP BY s.lesson_id, s.lesson_revision_id, s.epoch, r.id, r.revision_number
        ORDER BY s.lesson_id, r.revision_number`,
      args: [accountId],
    });
    const byLesson = new Map<string, ProgressSummary>();
    for (const row of result.rows) {
      const lessonId = String(row.lesson_id);
      const summary = byLesson.get(lessonId) ?? {
        lessonId,
        lessonRevisionId: String(row.lesson_revision_id),
        epoch: Number(row.epoch),
        revisions: [],
        lastActivityAt: null,
      };
      byLesson.set(lessonId, summary);
      if (!Number(row.events)) continue;
      summary.revisions.push({
        revisionId: String(row.revision_id),
        cardsSeen: Number(row.cards_seen),
        conceptsLearned: Number(row.concepts_learned),
      });
      summary.lastActivityAt = Math.max(
        summary.lastActivityAt ?? 0,
        Number(row.last_activity_at),
      );
    }
    return [...byLesson.values()];
  }

  async evidence(
    accountId: string,
    lessonIds: string[],
  ): Promise<Map<string, SyncEvent[]>> {
    const byLesson = new Map<string, SyncEvent[]>();
    if (!lessonIds.length) return byLesson;
    const result = await this.db.execute({
      sql: `SELECT e.*, s.lesson_id FROM progress_streams s
        JOIN lesson_revisions r ON r.lesson_id = s.lesson_id
        JOIN progress_events e ON e.account_id = s.account_id AND e.lesson_revision_id = r.id AND e.epoch = s.epoch
        WHERE s.account_id = ? AND s.lesson_id IN (${lessonIds.map(() => "?").join(", ")})
        ORDER BY e.seq`,
      args: [accountId, ...lessonIds],
    });
    for (const row of result.rows) {
      const lessonId = String(row.lesson_id);
      const events = byLesson.get(lessonId) ?? [];
      byLesson.set(lessonId, events);
      events.push(rowEvent(row as Record<string, unknown>).event);
    }
    return byLesson;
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
    scope: Evidence,
    afterSeq: number,
    limit: number,
  ): Promise<{ events: StoredSyncEvent[]; hasMore: boolean }> {
    const result = await this.db.execute({
      sql: `SELECT * FROM ${TABLES[stream]} WHERE account_id = ? AND ${scoped(scope)} AND epoch = ? AND seq > ? ORDER BY seq LIMIT ?`,
      args: [accountId, scopeId(scope), scope.epoch, afterSeq, limit + 1],
    });
    const events = result.rows.map((row) =>
      rowEvent(row as Record<string, unknown>),
    );
    return { events: events.slice(0, limit), hasMore: events.length > limit };
  }

  async answers(
    accountId: string,
    since: number,
    limit: number,
  ): Promise<StoredSyncEvent[]> {
    const result = await this.db.execute({
      sql: "SELECT * FROM progress_events WHERE account_id = ? AND received_at >= ? AND type = 'question_answered' ORDER BY received_at DESC, seq DESC LIMIT ?",
      args: [accountId, since, limit],
    });
    return result.rows.map((row) => rowEvent(row as Record<string, unknown>));
  }

  async answered(accountId: string, eventIds: string[]): Promise<boolean> {
    if (!eventIds.length) return false;
    const result = await this.db.execute({
      sql: "SELECT 1 FROM progress_events WHERE account_id = ? AND id IN (SELECT value FROM json_each(?)) AND type = 'question_answered' LIMIT 1",
      args: [accountId, JSON.stringify(eventIds)],
    });
    return result.rows.length > 0;
  }

  async all(
    accountId: string,
    stream: StreamName,
    scope: Evidence,
  ): Promise<StoredSyncEvent[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM ${TABLES[stream]} WHERE account_id = ? AND ${scoped(scope)} AND epoch = ? ORDER BY seq`,
      args: [accountId, scopeId(scope), scope.epoch],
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
      const { lessonId, lessonRevisionId, epoch } = stream;
      if (key !== `${accountId}/${lessonId}`) continue;
      const rows = this.tables.learning.filter((row) =>
        this.inScope(row, accountId, { lessonId, epoch }),
      );
      const revisionIds = new Set(
        rows.map(({ event }) => event.lessonRevisionId),
      );
      summaries.push({
        lessonId,
        lessonRevisionId,
        epoch,
        revisions: [...revisionIds].map((revisionId) => {
          const progress = reduceProgress(
            { concepts: [] },
            rows
              .map(({ event }) => event)
              .filter((event) => event.lessonRevisionId === revisionId),
          );
          return {
            revisionId,
            cardsSeen: progress.cardsSeen.size,
            conceptsLearned: progress.learnedConcepts.size,
          };
        }),
        lastActivityAt: rows.at(-1)?.receivedAt ?? null,
      });
    }
    return Promise.resolve(summaries);
  }

  evidence(
    accountId: string,
    lessonIds: string[],
  ): Promise<Map<string, SyncEvent[]>> {
    const byLesson = new Map<string, SyncEvent[]>();
    for (const lessonId of lessonIds) {
      const stream = this.streams.get(`${accountId}/${lessonId}`);
      if (!stream) continue;
      const { epoch } = stream;
      const events = this.tables.learning
        .filter((row) => this.inScope(row, accountId, { lessonId, epoch }))
        .map(({ event }) => structuredClone(event));
      if (events.length) byLesson.set(lessonId, events);
    }
    return Promise.resolve(byLesson);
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
    scope: Evidence,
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

  answers(
    accountId: string,
    since: number,
    limit: number,
  ): Promise<StoredSyncEvent[]> {
    return Promise.resolve(
      this.tables.learning
        .filter(
          (row) =>
            row.accountId === accountId &&
            row.receivedAt >= since &&
            row.event.type === "question_answered",
        )
        .reverse()
        .slice(0, limit)
        .map(({ accountId: _account, lessonId: _lesson, ...row }) =>
          structuredClone(row),
        ),
    );
  }

  answered(accountId: string, eventIds: string[]): Promise<boolean> {
    return Promise.resolve(
      this.tables.learning.some(
        (row) =>
          row.accountId === accountId &&
          row.event.type === "question_answered" &&
          eventIds.includes(row.event.id),
      ),
    );
  }

  all(
    accountId: string,
    stream: StreamName,
    scope: Evidence,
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
    row: StoredSyncEvent & { accountId: string; lessonId: string },
    accountId: string,
    scope: Evidence,
  ): boolean {
    return (
      row.accountId === accountId &&
      ("lessonRevisionId" in scope
        ? row.event.lessonRevisionId === scope.lessonRevisionId
        : row.lessonId === scope.lessonId) &&
      row.event.epoch === scope.epoch
    );
  }
}

export { LEARNING_STREAM };
