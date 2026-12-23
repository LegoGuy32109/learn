// Labels and the log of the changes agents make with them. The hourly limit counts the log, so a
// change is written there before it is made: two calls at once cannot both take the last place.
import type { Client, Row } from "../db.ts";
import type { AccountMemory } from "./accounts.ts";
import type { LessonMemory } from "./erasures.ts";
import { MAX_CHANGES_PER_HOUR, MAX_LABELS } from "../../shared/agents/label.js";

export const HOUR_MS = 3_600_000;
/** How stale `last_used_at` may get. A write for every read would be waste. */
const USED_EVERY_MS = 60_000;

export interface Label {
  id: string;
  name: string;
  phrase: string;
  createdAt: number;
  lastUsedAt: number | null;
  /** How many different lessons calls with this label changed, without the changes that were undone. */
  lessonsChanged: number;
  /** The same for comments, and for notes. */
  threadsChanged: number;
  notesChanged: number;
}

/** A label that does not work anymore, whose changes can still be undone. */
export interface FormerLabel {
  id: string;
  name: string;
  turnedOffAt: number;
  lessonsChanged: number;
  threadsChanged: number;
  notesChanged: number;
}

/** One row of the log. */
export interface LoggedChange extends Omit<ChangeRequest, "changes"> {
  id: number;
  lessonId: string | null;
  subjectId: string | null;
  before: unknown;
  changedAt: number;
}

/** The label a call presented, with the account it opens. */
export interface KnownLabel {
  id: string;
  accountId: string;
  displayName: string;
  revoked: boolean;
}

export type LessonAction = "add" | "update" | "tags" | "archive" | "delete";
export type ThreadAction = "reply" | "settle";
/** `note` saves one or replaces its wording. */
export type NoteAction = "note" | "retire";
export type AgentAction = LessonAction | ThreadAction | NoteAction;

const THREAD_ACTIONS: AgentAction[] = ["reply", "settle"];
const NOTE_ACTIONS: AgentAction[] = ["note", "retire"];

export const isNoteChange = ({ action }: { action: AgentAction }) =>
  NOTE_ACTIONS.includes(action);

/** One lesson, comment or note a labeled call is about to change, and what it was before. */
export interface PlannedChange {
  /** Null while a new lesson has no ID yet; `settle` fills it in. */
  lessonId: string | null;
  /** The comment or note, when the change is not about a lesson. */
  subjectId?: string;
  before: unknown;
}

export interface ChangeRequest {
  accountId: string;
  labelId: string;
  agent: string;
  action: AgentAction;
  address: string | null;
  userAgent: string | null;
  changes: PlannedChange[];
}

/** The log rows a change was written to, or how long until it fits under the hourly limit. */
export type Reservation =
  { ok: true; ids: number[] } | { ok: false; retryAfterMs: number };

export interface AgentRepository {
  /** The account's working labels, oldest first. */
  labels(accountId: string): Promise<Label[]>;
  /** Labels that were turned off or replaced, whose changes stand, the last one first. */
  formerLabels(accountId: string): Promise<FormerLabel[]>;
  /** What a label of the account changed since a time and nobody undid, oldest first. */
  changes(
    accountId: string,
    labelId: string,
    since: number,
  ): Promise<LoggedChange[]>;
  /** Record that these changes were undone. */
  markUndone(ids: number[]): Promise<void>;
  /** Null when the account already has the most labels it can have. */
  createLabel(
    accountId: string,
    name: string,
    phrase: string,
  ): Promise<Label | null>;
  /** Turn one label off and give its name to a new phrase. Null when it is not a working label of the account. */
  replaceLabel(
    accountId: string,
    id: string,
    phrase: string,
  ): Promise<Label | null>;
  /** False when it is not a working label of the account. */
  turnOffLabel(accountId: string, id: string): Promise<boolean>;
  /** The label with this phrase, revoked or not. Finding a working one records that it was used. */
  findLabel(phrase: string): Promise<KnownLabel | null>;
  /** Write a change to the log if the account's hour has room for all of it, or write nothing. */
  reserve(change: ChangeRequest): Promise<Reservation>;
  /** Name the lesson a new log row turned out to be about. */
  settle(id: number, lessonId: string): Promise<void>;
  /** Take back log rows of a change that was not made. */
  release(ids: number[]): Promise<void>;
}

/** When the oldest of the last hour's changes that must expire first does so. */
function waitFor(times: number[], adding: number, now: number): number {
  const excess = times.length + adding - MAX_CHANGES_PER_HOUR;
  const last = times[Math.min(excess, times.length) - 1] ?? now;
  return Math.max(1000, last + HOUR_MS - now);
}

function rowLabel(row: Row): Label {
  return {
    id: String(row.id),
    name: String(row.name),
    phrase: String(row.phrase),
    createdAt: Number(row.created_at),
    lastUsedAt: row.last_used_at == null ? null : Number(row.last_used_at),
    lessonsChanged: Number(row.lessons_changed),
    threadsChanged: Number(row.threads_changed),
    notesChanged: Number(row.notes_changed),
  };
}

/** How many different subjects the changes `c` with one of these actions are about. */
const subjects = (actions: AgentAction[]) =>
  `COUNT(DISTINCT CASE WHEN c.action IN (${actions.map((one) => `'${one}'`).join(", ")}) THEN c.subject_id END)`;

export class TursoAgentRepository implements AgentRepository {
  constructor(
    private db: Client,
    private clock: () => number = Date.now,
  ) {}

  async labels(accountId: string): Promise<Label[]> {
    const result = await this.db.execute({
      sql: `SELECT l.id, l.name, l.phrase, l.created_at, l.last_used_at, COUNT(DISTINCT c.lesson_id) AS lessons_changed, ${subjects(THREAD_ACTIONS)} AS threads_changed, ${subjects(NOTE_ACTIONS)} AS notes_changed FROM agent_labels l LEFT JOIN agent_changes c ON c.label_id = l.id AND c.undone_at IS NULL WHERE l.account_id = ? AND l.revoked_at IS NULL GROUP BY l.id ORDER BY l.created_at, l.id`,
      args: [accountId],
    });
    return result.rows.map(rowLabel);
  }

  async formerLabels(accountId: string): Promise<FormerLabel[]> {
    const result = await this.db.execute({
      sql: `SELECT l.id, l.name, l.revoked_at, COUNT(DISTINCT c.lesson_id) AS lessons_changed, ${subjects(THREAD_ACTIONS)} AS threads_changed, ${subjects(NOTE_ACTIONS)} AS notes_changed FROM agent_labels l JOIN agent_changes c ON c.label_id = l.id AND c.undone_at IS NULL WHERE l.account_id = ? AND l.revoked_at IS NOT NULL GROUP BY l.id HAVING lessons_changed > 0 OR threads_changed > 0 OR notes_changed > 0 ORDER BY l.revoked_at DESC, l.id`,
      args: [accountId],
    });
    return result.rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      turnedOffAt: Number(row.revoked_at),
      lessonsChanged: Number(row.lessons_changed),
      threadsChanged: Number(row.threads_changed),
      notesChanged: Number(row.notes_changed),
    }));
  }

  async changes(
    accountId: string,
    labelId: string,
    since: number,
  ): Promise<LoggedChange[]> {
    const result = await this.db.execute({
      sql: "SELECT * FROM agent_changes WHERE account_id = ? AND label_id = ? AND changed_at >= ? AND undone_at IS NULL AND (lesson_id IS NOT NULL OR subject_id IS NOT NULL) ORDER BY id",
      args: [accountId, labelId, since],
    });
    return result.rows.map((row) => ({
      id: Number(row.id),
      accountId: String(row.account_id),
      labelId: String(row.label_id),
      agent: String(row.agent),
      action: String(row.action) as AgentAction,
      lessonId: row.lesson_id == null ? null : String(row.lesson_id),
      subjectId: row.subject_id == null ? null : String(row.subject_id),
      before: JSON.parse(String(row.before_json)),
      address: row.address == null ? null : String(row.address),
      userAgent: row.user_agent == null ? null : String(row.user_agent),
      changedAt: Number(row.changed_at),
    }));
  }

  async markUndone(ids: number[]): Promise<void> {
    if (!ids.length) return;
    await this.db.execute({
      sql: `UPDATE agent_changes SET undone_at = ? WHERE id IN (${ids.map(() => "?").join(", ")})`,
      args: [this.clock(), ...ids],
    });
  }

  async createLabel(
    accountId: string,
    name: string,
    phrase: string,
  ): Promise<Label | null> {
    const id = crypto.randomUUID();
    const now = this.clock();
    const result = await this.db.execute({
      sql: "INSERT INTO agent_labels(id, account_id, name, phrase, created_at) SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM agent_labels WHERE account_id = ? AND revoked_at IS NULL) < ?",
      args: [id, accountId, name, phrase, now, accountId, MAX_LABELS],
    });
    if (!result.rowsAffected) return null;
    return {
      id,
      name,
      phrase,
      createdAt: now,
      lastUsedAt: null,
      lessonsChanged: 0,
      threadsChanged: 0,
      notesChanged: 0,
    };
  }

  async replaceLabel(
    accountId: string,
    id: string,
    phrase: string,
  ): Promise<Label | null> {
    const next = crypto.randomUUID();
    const now = this.clock();
    // The insert reads the old row, so it adds nothing when that is not a working label.
    const [added] = await this.db.batch(
      [
        {
          sql: "INSERT INTO agent_labels(id, account_id, name, phrase, created_at) SELECT ?, account_id, name, ?, ? FROM agent_labels WHERE id = ? AND account_id = ? AND revoked_at IS NULL",
          args: [next, phrase, now, id, accountId],
        },
        {
          sql: "UPDATE agent_labels SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL",
          args: [now, id, accountId],
        },
      ],
      "immediate",
    );
    if (!added.rowsAffected) return null;
    const labels = await this.labels(accountId);
    return labels.find((label) => label.id === next) ?? null;
  }

  async turnOffLabel(accountId: string, id: string): Promise<boolean> {
    const result = await this.db.execute({
      sql: "UPDATE agent_labels SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL",
      args: [this.clock(), id, accountId],
    });
    return result.rowsAffected > 0;
  }

  async findLabel(phrase: string): Promise<KnownLabel | null> {
    const result = await this.db.execute({
      sql: "SELECT l.id, l.account_id, l.last_used_at, l.revoked_at, a.display_name FROM agent_labels l JOIN accounts a ON a.id = l.account_id WHERE l.phrase = ?",
      args: [phrase],
    });
    if (!result.rows.length) return null;
    const row = result.rows[0];
    const revoked = row.revoked_at != null;
    const now = this.clock();
    if (!revoked && now - Number(row.last_used_at ?? 0) > USED_EVERY_MS) {
      await this.db.execute({
        sql: "UPDATE agent_labels SET last_used_at = ? WHERE id = ?",
        args: [now, String(row.id)],
      });
    }
    return {
      id: String(row.id),
      accountId: String(row.account_id),
      displayName: String(row.display_name),
      revoked,
    };
  }

  async reserve(change: ChangeRequest): Promise<Reservation> {
    const now = this.clock();
    const since = now - HOUR_MS;
    const count = change.changes.length;
    // One statement, so the count and the rows it allows are one step in the database.
    const result = await this.db.execute({
      sql: "INSERT INTO agent_changes(account_id, label_id, agent, action, lesson_id, subject_id, before_json, address, user_agent, changed_at) SELECT ?, ?, ?, ?, json_extract(value, '$.lessonId'), json_extract(value, '$.subjectId'), json_extract(value, '$.before'), ?, ?, ? FROM json_each(?) WHERE (SELECT COUNT(*) FROM agent_changes WHERE account_id = ? AND changed_at > ?) + ? <= ? RETURNING id",
      args: [
        change.accountId,
        change.labelId,
        change.agent,
        change.action,
        change.address,
        change.userAgent,
        now,
        JSON.stringify(
          change.changes.map(({ lessonId, subjectId = null, before }) => ({
            lessonId,
            subjectId,
            before: JSON.stringify(before),
          })),
        ),
        change.accountId,
        since,
        count,
        MAX_CHANGES_PER_HOUR,
      ],
    });
    if (result.rows.length) {
      return { ok: true, ids: result.rows.map((row) => Number(row.id)) };
    }
    const recent = await this.db.execute({
      sql: "SELECT changed_at FROM agent_changes WHERE account_id = ? AND changed_at > ? ORDER BY changed_at",
      args: [change.accountId, since],
    });
    const times = recent.rows.map((row) => Number(row.changed_at));
    return { ok: false, retryAfterMs: waitFor(times, count, now) };
  }

  async settle(id: number, lessonId: string): Promise<void> {
    await this.db.execute({
      sql: "UPDATE agent_changes SET lesson_id = ? WHERE id = ?",
      args: [lessonId, id],
    });
  }

  async release(ids: number[]): Promise<void> {
    if (!ids.length) return;
    await this.db.execute({
      sql: `DELETE FROM agent_changes WHERE id IN (${ids.map(() => "?").join(", ")})`,
      args: ids,
    });
  }
}

interface MemoryLabel extends Omit<
  Label,
  "lessonsChanged" | "threadsChanged" | "notesChanged"
> {
  accountId: string;
  revokedAt: number | null;
}

/** The in-memory twin, for the database-free application. A parity test holds it to the SQL. */
export class MemoryAgentRepository
  implements AgentRepository, AccountMemory, LessonMemory
{
  private all: MemoryLabel[] = [];
  /** Tests read this. */
  readonly log: LoggedChange[] = [];
  private undone = new Set<number>();
  private nextId = 1;

  constructor(
    private accounts: Array<{ id: string; displayName: string }>,
    private clock: () => number = Date.now,
  ) {}

  forgetAccount(accountId: string): void {
    this.all = this.all.filter((label) => label.accountId !== accountId);
    this.accounts = this.accounts.filter(({ id }) => id !== accountId);
    const kept = this.log.filter((change) => change.accountId !== accountId);
    this.log.splice(0, this.log.length, ...kept);
  }

  forgetLesson(_accountId: string, lessonId: string): void {
    for (const row of this.log) {
      if (row.lessonId === lessonId) {
        Object.assign(row, { lessonId: null, before: {} });
      }
    }
  }

  /** What the learner calls a label, working or not. */
  labelName(id: string): string | null {
    return this.all.find((label) => label.id === id)?.name ?? null;
  }

  /** The comment or note is gone, so the log says nothing of it anymore. */
  forgetSubject(id: string): void {
    for (const row of this.log) {
      if (row.subjectId === id) {
        Object.assign(row, { subjectId: null, before: {} });
      }
    }
  }

  private working(accountId: string): MemoryLabel[] {
    return this.all.filter(
      (label) => label.accountId === accountId && label.revokedAt === null,
    );
  }

  private shown(label: MemoryLabel): Label {
    const { accountId: _accountId, revokedAt: _revokedAt, ...rest } = label;
    return { ...rest, ...this.changed(label.id) };
  }

  private changed(labelId: string) {
    const standing = this.log.filter(
      (row) => row.labelId === labelId && !this.undone.has(row.id),
    );
    const about = (actions: AgentAction[]) =>
      new Set(
        standing.flatMap((row) =>
          actions.includes(row.action) ? (row.subjectId ?? []) : [],
        ),
      ).size;
    return {
      lessonsChanged: new Set(standing.flatMap((row) => row.lessonId ?? []))
        .size,
      threadsChanged: about(THREAD_ACTIONS),
      notesChanged: about(NOTE_ACTIONS),
    };
  }

  formerLabels(accountId: string): Promise<FormerLabel[]> {
    return Promise.resolve(
      this.all
        .filter(
          (label) => label.accountId === accountId && label.revokedAt !== null,
        )
        .map(({ id, name, revokedAt }) => ({
          id,
          name,
          turnedOffAt: revokedAt!,
          ...this.changed(id),
        }))
        .filter(
          ({ lessonsChanged, threadsChanged, notesChanged }) =>
            lessonsChanged + threadsChanged + notesChanged > 0,
        )
        .sort((a, b) => b.turnedOffAt - a.turnedOffAt),
    );
  }

  changes(
    accountId: string,
    labelId: string,
    since: number,
  ): Promise<LoggedChange[]> {
    return Promise.resolve(
      this.log.filter(
        (row) =>
          row.accountId === accountId &&
          row.labelId === labelId &&
          (row.lessonId !== null || row.subjectId !== null) &&
          row.changedAt >= since &&
          !this.undone.has(row.id),
      ),
    );
  }

  markUndone(ids: number[]): Promise<void> {
    for (const id of ids) this.undone.add(id);
    return Promise.resolve();
  }

  labels(accountId: string): Promise<Label[]> {
    return Promise.resolve(
      this.working(accountId).map((label) => this.shown(label)),
    );
  }

  createLabel(
    accountId: string,
    name: string,
    phrase: string,
  ): Promise<Label | null> {
    if (this.working(accountId).length >= MAX_LABELS) {
      return Promise.resolve(null);
    }
    const label = {
      id: crypto.randomUUID(),
      accountId,
      name,
      phrase,
      createdAt: this.clock(),
      lastUsedAt: null,
      revokedAt: null,
    };
    this.all.push(label);
    return Promise.resolve(this.shown(label));
  }

  async replaceLabel(
    accountId: string,
    id: string,
    phrase: string,
  ): Promise<Label | null> {
    const old = this.working(accountId).find((label) => label.id === id);
    if (!old) return null;
    old.revokedAt = this.clock();
    return await this.createLabel(accountId, old.name, phrase);
  }

  turnOffLabel(accountId: string, id: string): Promise<boolean> {
    const label = this.working(accountId).find((found) => found.id === id);
    if (label) label.revokedAt = this.clock();
    return Promise.resolve(label !== undefined);
  }

  findLabel(phrase: string): Promise<KnownLabel | null> {
    const label = this.all.find((found) => found.phrase === phrase);
    if (!label) return Promise.resolve(null);
    const revoked = label.revokedAt !== null;
    const now = this.clock();
    if (!revoked && now - (label.lastUsedAt ?? 0) > USED_EVERY_MS) {
      label.lastUsedAt = now;
    }
    const account = this.accounts.find(({ id }) => id === label.accountId);
    return Promise.resolve({
      id: label.id,
      accountId: label.accountId,
      displayName: account?.displayName ?? "",
      revoked,
    });
  }

  reserve({ changes, ...change }: ChangeRequest): Promise<Reservation> {
    const now = this.clock();
    const times = this.log
      .filter(
        (row) =>
          row.accountId === change.accountId && row.changedAt > now - HOUR_MS,
      )
      .map((row) => row.changedAt);
    if (times.length + changes.length > MAX_CHANGES_PER_HOUR) {
      return Promise.resolve({
        ok: false,
        retryAfterMs: waitFor(times, changes.length, now),
      });
    }
    const rows = changes.map((planned) => ({
      ...change,
      subjectId: null,
      ...planned,
      id: this.nextId++,
      changedAt: now,
    }));
    this.log.push(...rows);
    return Promise.resolve({ ok: true, ids: rows.map((row) => row.id) });
  }

  settle(id: number, lessonId: string): Promise<void> {
    const row = this.log.find((found) => found.id === id);
    if (row) row.lessonId = lessonId;
    return Promise.resolve();
  }

  release(ids: number[]): Promise<void> {
    for (const id of ids) {
      const index = this.log.findIndex((row) => row.id === id);
      if (index >= 0) this.log.splice(index, 1);
    }
    return Promise.resolve();
  }
}
