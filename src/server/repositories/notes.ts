// What agents noted about the learner. A note is a chain of wordings with one that stands, so an agent
// never rewrites what another wrote and an undo finds what was there before. Every query names the
// account, and deleting a note removes every wording for good.
import type { Client, Row } from "../db.ts";
import type {
  EndedNoteReply,
  NoteReply,
  NoteRequest,
} from "../../shared/api/v1.d.ts";
import {
  LEARNERS_WORDINGS,
  MAX_NOTES,
  MAX_WORDINGS,
} from "../../shared/memory/note.js";
import type { AccountMemory } from "./accounts.ts";

/** An undo after a leak still finds a wording that ended this recently, so it is never cleared away. */
export const KEEP_ENDED_MS = 30 * 86_400_000;

/** A wording as it is stored. The one that stands has not ended. */
export type Wording = NoteReply &
  Pick<EndedNoteReply, "endedBy"> & { endedAt: number | null };

/** A wording as it is about to be stored. */
export interface NoteDraft extends NoteRequest {
  wordingId: string;
  /** The label and the name an agent wrote it with, or null for the learner. */
  by: { labelId: string; agent: string } | null;
}

/**
 * `stale`: another wording stands now. `learners`: the learner wrote the one that stands. `same`: a
 * note that stands says exactly this. `full`: there is no room for another.
 */
export type NoteRefusal = "missing" | "stale" | "learners" | "same" | "full";
export type NoteOutcome =
  { ok: true; note: NoteReply } | { ok: false; reason: NoteRefusal };

export interface NoteRepository {
  /** The wordings that stand, or every one there is, oldest first. */
  wordings(accountId: string, which: "standing" | "all"): Promise<Wording[]>;
  add(
    accountId: string,
    noteId: string,
    draft: NoteDraft,
  ): Promise<NoteOutcome>;
  /** Put another wording in the place of the one that stands. `base` is the one the writer read. */
  replace(
    accountId: string,
    noteId: string,
    draft: NoteDraft,
    base: string | null,
  ): Promise<NoteOutcome>;
  /** End a note without another wording, or say why not. */
  retire(
    accountId: string,
    noteId: string,
    agent: string,
  ): Promise<"missing" | "learners" | null>;
  /** Remove every wording. False when the account has no such note. */
  erase(accountId: string, noteId: string): Promise<boolean>;
  /** Undo: remove one wording. When it was the one that stands, the one before stands again. */
  takeBack(accountId: string, noteId: string, wordingId: string): Promise<void>;
  /** Undo: let the last wording of a retired note stand again. */
  standAgain(accountId: string, noteId: string): Promise<void>;
}

/** The wording without the fields that only an ended one needs. */
export function standingNote(wording: Wording): NoteReply {
  const { endedAt: _endedAt, endedBy: _endedBy, ...note } = wording;
  return note;
}

const spelled = (text: string) => text.replaceAll(/\s+/g, " ").toLowerCase();

/** How many wordings there may be before this writer's next one. */
const room = (by: NoteDraft["by"]) =>
  by ? MAX_WORDINGS - LEARNERS_WORDINGS : MAX_WORDINGS;

/** Why a wording cannot be stored, or null when it can. */
function refusal(
  standing: Wording[],
  stored: number,
  draft: NoteDraft,
  change: { noteId: string; base: string | null } | null,
): NoteRefusal | null {
  if (change) {
    const now = standing.find(({ id }) => id === change.noteId);
    if (!now) return "missing";
    if (draft.by && now.from === "learner") return "learners";
    if (change.base !== null && change.base !== now.wordingId) return "stale";
  }
  const same = standing.some(
    (one) =>
      one.kind === draft.kind &&
      one.topic === draft.topic &&
      spelled(one.body) === spelled(draft.body) &&
      (one.id !== change?.noteId || one.basis === draft.basis),
  );
  if (same) return "same";
  const full =
    stored >= room(draft.by) || (!change && standing.length >= MAX_NOTES);
  return full ? "full" : null;
}

function rowWording(row: Row): Wording {
  const agent = row.label_id != null;
  return {
    id: String(row.note_id),
    wordingId: String(row.id),
    kind: String(row.kind) as NoteRequest["kind"],
    topic: row.topic == null ? null : String(row.topic),
    body: String(row.body),
    basis: String(row.basis) as NoteRequest["basis"],
    evidence: JSON.parse(String(row.evidence_json)) as string[],
    from: agent ? "agent" : "learner",
    agent: agent ? String(row.agent) : null,
    label: agent ? String(row.label_name) : null,
    createdAt: Number(row.created_at),
    endedAt: row.ended_at == null ? null : Number(row.ended_at),
    endedBy: row.ended_by == null ? null : String(row.ended_by),
  };
}

const COLUMNS =
  "id, note_id, account_id, kind, topic, body, basis, evidence_json, label_id, agent, created_at";

export class TursoNoteRepository implements NoteRepository {
  constructor(
    private db: Client,
    private clock: () => number = Date.now,
  ) {}

  async wordings(
    accountId: string,
    which: "standing" | "all",
  ): Promise<Wording[]> {
    const result = await this.db.execute({
      sql: `SELECT m.*, l.name AS label_name FROM agent_memories m LEFT JOIN agent_labels l ON l.id = m.label_id WHERE m.account_id = ?${which === "standing" ? " AND m.ended_at IS NULL" : ""} ORDER BY m.created_at, m.rowid`,
      args: [accountId],
    });
    return result.rows.map(rowWording);
  }

  private async noteOf(accountId: string, noteId: string) {
    const standing = await this.wordings(accountId, "standing");
    return standing.find(({ id }) => id === noteId) ?? null;
  }

  /** Clear away the wordings that ended longest ago when there is no room for one more. Answers how many are left. */
  private async makeRoom(accountId: string, most: number): Promise<number> {
    const counted = await this.db.execute({
      sql: "SELECT COUNT(*) AS stored FROM agent_memories WHERE account_id = ?",
      args: [accountId],
    });
    const stored = Number(counted.rows[0].stored);
    if (stored < most) return stored;
    const cleared = await this.db.execute({
      sql: "DELETE FROM agent_memories WHERE id IN (SELECT id FROM agent_memories WHERE account_id = ? AND ended_at < ? ORDER BY ended_at LIMIT ?)",
      args: [accountId, this.clock() - KEEP_ENDED_MS, stored - most + 1],
    });
    return stored - cleared.rowsAffected;
  }

  /** The values of `COLUMNS`. */
  private row(accountId: string, noteId: string, draft: NoteDraft) {
    return [
      draft.wordingId,
      noteId,
      accountId,
      draft.kind,
      draft.topic,
      draft.body,
      draft.basis,
      JSON.stringify(draft.evidence),
      draft.by?.labelId ?? null,
      draft.by?.agent ?? null,
      this.clock(),
    ];
  }

  private async stored(
    accountId: string,
    noteId: string,
    { wordingId }: NoteDraft,
  ): Promise<NoteOutcome> {
    const note = await this.noteOf(accountId, noteId);
    return note?.wordingId === wordingId
      ? { ok: true, note: standingNote(note) }
      : { ok: false, reason: note ? "stale" : "missing" };
  }

  async add(
    accountId: string,
    noteId: string,
    draft: NoteDraft,
  ): Promise<NoteOutcome> {
    const stored = await this.makeRoom(accountId, room(draft.by));
    const standing = await this.wordings(accountId, "standing");
    const reason = refusal(standing, stored, draft, null);
    if (reason) return { ok: false, reason };
    // The count is asked again in the same statement, so of two calls at once one cannot pass the limit.
    const added = await this.db.execute({
      sql: `INSERT INTO agent_memories(${COLUMNS}) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM agent_memories WHERE account_id = ? AND ended_at IS NULL) < ?`,
      args: [...this.row(accountId, noteId, draft), accountId, MAX_NOTES],
    });
    if (!added.rowsAffected) return { ok: false, reason: "full" };
    return await this.stored(accountId, noteId, draft);
  }

  async replace(
    accountId: string,
    noteId: string,
    draft: NoteDraft,
    base: string | null,
  ): Promise<NoteOutcome> {
    const stored = await this.makeRoom(accountId, room(draft.by));
    const standing = await this.wordings(accountId, "standing");
    const reason = refusal(standing, stored, draft, { noteId, base });
    if (reason) return { ok: false, reason };
    const before = standing.find(({ id }) => id === noteId)!;
    const now = this.clock();
    const by = draft.by?.agent ?? null;
    // The insert happens only where the update ended the wording that was read, both or neither.
    await this.db.batch(
      [
        {
          sql: "UPDATE agent_memories SET ended_at = ?, ended_by = ? WHERE id = ? AND account_id = ? AND ended_at IS NULL",
          args: [now, by, before.wordingId, accountId],
        },
        {
          sql: `INSERT INTO agent_memories(${COLUMNS}) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM agent_memories WHERE id = ? AND ended_at = ?) AND NOT EXISTS (SELECT 1 FROM agent_memories WHERE note_id = ? AND ended_at IS NULL)`,
          args: [
            ...this.row(accountId, noteId, draft),
            before.wordingId,
            now,
            noteId,
          ],
        },
      ],
      "immediate",
    );
    return await this.stored(accountId, noteId, draft);
  }

  async retire(accountId: string, noteId: string, agent: string) {
    const ended = await this.db.execute({
      sql: "UPDATE agent_memories SET ended_at = ?, ended_by = ? WHERE note_id = ? AND account_id = ? AND ended_at IS NULL AND label_id IS NOT NULL",
      args: [this.clock(), agent, noteId, accountId],
    });
    if (ended.rowsAffected) return null;
    return (await this.noteOf(accountId, noteId)) ? "learners" : "missing";
  }

  async erase(accountId: string, noteId: string): Promise<boolean> {
    const [, gone] = await this.db.batch(
      [
        "UPDATE agent_changes SET subject_id = NULL, before_json = '{}' WHERE subject_id = ? AND account_id = ?",
        "DELETE FROM agent_memories WHERE note_id = ? AND account_id = ?",
      ].map((sql) => ({ sql, args: [noteId, accountId] })),
      "immediate",
    );
    return gone.rowsAffected > 0;
  }

  /** The newest wording stands again, unless one stands already. */
  private reopened(accountId: string, noteId: string) {
    return {
      sql: "UPDATE agent_memories SET ended_at = NULL, ended_by = NULL WHERE id = (SELECT id FROM agent_memories WHERE note_id = ?1 AND account_id = ?2 ORDER BY created_at DESC, rowid DESC LIMIT 1) AND NOT EXISTS (SELECT 1 FROM agent_memories WHERE note_id = ?1 AND ended_at IS NULL)",
      args: [noteId, accountId],
    };
  }

  async takeBack(accountId: string, noteId: string, wordingId: string) {
    const now = await this.noteOf(accountId, noteId);
    const removal = {
      sql: "DELETE FROM agent_memories WHERE id = ? AND note_id = ? AND account_id = ?",
      args: [wordingId, noteId, accountId],
    };
    await this.db.batch(
      now?.wordingId === wordingId
        ? [removal, this.reopened(accountId, noteId)]
        : [removal],
      "immediate",
    );
  }

  async standAgain(accountId: string, noteId: string) {
    await this.db.execute(this.reopened(accountId, noteId));
  }
}

/** The in-memory twin, for the database-free application. The tests hold it to the SQL. */
export class MemoryNoteRepository implements NoteRepository, AccountMemory {
  private all: Array<Wording & { accountId: string }> = [];

  constructor(
    /** What the change log knows of labels, and has to forget of notes. */
    private agents: {
      labelName(id: string): string | null;
      forgetSubject(id: string): void;
    },
    private clock: () => number = Date.now,
  ) {}

  forgetAccount(accountId: string): void {
    this.all = this.all.filter((one) => one.accountId !== accountId);
  }

  private of(accountId: string, noteId: string) {
    return this.all.filter(
      (one) => one.accountId === accountId && one.id === noteId,
    );
  }

  private standing(accountId: string, noteId: string) {
    return this.of(accountId, noteId).find(({ endedAt }) => endedAt === null);
  }

  wordings(accountId: string, which: "standing" | "all"): Promise<Wording[]> {
    return Promise.resolve(
      this.all
        .filter(
          (one) =>
            one.accountId === accountId &&
            (which === "all" || one.endedAt === null),
        )
        .map(({ accountId: _accountId, ...wording }) => wording),
    );
  }

  private makeRoom(accountId: string, most: number): number {
    const mine = this.all.filter((one) => one.accountId === accountId);
    const old = mine
      .filter(
        ({ endedAt }) =>
          endedAt !== null && endedAt < this.clock() - KEEP_ENDED_MS,
      )
      .sort((a, b) => a.endedAt! - b.endedAt!)
      .slice(0, Math.max(0, mine.length - most + 1));
    this.all = this.all.filter((one) => !old.includes(one));
    return mine.length - old.length;
  }

  private store(
    accountId: string,
    noteId: string,
    { by, ...draft }: NoteDraft,
  ): NoteOutcome {
    const wording: Wording = {
      ...draft,
      id: noteId,
      from: by ? "agent" : "learner",
      agent: by?.agent ?? null,
      label: by && this.agents.labelName(by.labelId),
      createdAt: this.clock(),
      endedAt: null,
      endedBy: null,
    };
    this.all.push({ ...wording, accountId });
    return { ok: true, note: standingNote(wording) };
  }

  async add(
    accountId: string,
    noteId: string,
    draft: NoteDraft,
  ): Promise<NoteOutcome> {
    const stored = this.makeRoom(accountId, room(draft.by));
    const standing = await this.wordings(accountId, "standing");
    const reason = refusal(standing, stored, draft, null);
    return reason
      ? { ok: false, reason }
      : this.store(accountId, noteId, draft);
  }

  async replace(
    accountId: string,
    noteId: string,
    draft: NoteDraft,
    base: string | null,
  ): Promise<NoteOutcome> {
    const stored = this.makeRoom(accountId, room(draft.by));
    const standing = await this.wordings(accountId, "standing");
    const reason = refusal(standing, stored, draft, { noteId, base });
    if (reason) return { ok: false, reason };
    Object.assign(this.standing(accountId, noteId)!, {
      endedAt: this.clock(),
      endedBy: draft.by?.agent ?? null,
    });
    return this.store(accountId, noteId, draft);
  }

  retire(
    accountId: string,
    noteId: string,
    agent: string,
  ): Promise<"missing" | "learners" | null> {
    const now = this.standing(accountId, noteId);
    if (!now) return Promise.resolve("missing");
    if (now.from === "learner") return Promise.resolve("learners");
    Object.assign(now, { endedAt: this.clock(), endedBy: agent });
    return Promise.resolve(null);
  }

  erase(accountId: string, noteId: string): Promise<boolean> {
    const gone = this.of(accountId, noteId);
    if (gone.length) this.agents.forgetSubject(noteId);
    this.all = this.all.filter((one) => !gone.includes(one));
    return Promise.resolve(gone.length > 0);
  }

  async takeBack(accountId: string, noteId: string, wordingId: string) {
    const stood = this.standing(accountId, noteId)?.wordingId === wordingId;
    this.all = this.all.filter(
      (one) => one.accountId !== accountId || one.wordingId !== wordingId,
    );
    if (stood) await this.standAgain(accountId, noteId);
  }

  standAgain(accountId: string, noteId: string): Promise<void> {
    const last = this.of(accountId, noteId).at(-1);
    if (last && !this.standing(accountId, noteId)) {
      Object.assign(last, { endedAt: null, endedBy: null });
    }
    return Promise.resolve();
  }
}
