// Undoing what one label changed. The log keeps what each change replaced, so a lesson goes back to
// how it was before the first of the changes that are undone.
import type { Dependencies } from "../dependencies.ts";
import { DeletedLessonError, StaleRevisionError } from "../errors.ts";
import { field } from "../../shared/json.js";
import { isNoteChange, type LoggedChange } from "../repositories/agents.ts";
import { type Settled, standing } from "../repositories/comments.ts";

/** How many lessons, comments and notes one request puts back. The browser asks again while some are left. */
export const UNDO_BATCH = 50;
/** How many are worked on at once. */
const AT_ONCE = 5;

type Repositories = Pick<
  Dependencies,
  "agents" | "lessons" | "comments" | "notes"
>;

/** Put one lesson back to before the first of these changes, oldest first. False when it could not be. */
async function putBack(
  { lessons }: Repositories,
  accountId: string,
  lessonId: string,
  changes: LoggedChange[],
): Promise<boolean> {
  const first = (action: LoggedChange["action"]) =>
    changes.find((change) => change.action === action)?.before;
  if (changes.some(({ action }) => action === "add")) {
    // It did not exist before. Deleting keeps it among the deleted lessons, so this can be taken back too.
    await lessons.deleteLesson(accountId, lessonId, "Undo in Settings");
    return true;
  }
  if (changes.some(({ action }) => action === "delete")) {
    await lessons.restore(accountId, [lessonId]);
  }
  const [standing] = await lessons.standing(accountId, [lessonId]);
  // Someone else deleted it since. It stays deleted, and its changes stay in the list.
  if (!standing) return false;
  const revisionId = field(first("update"), "revisionId");
  if (typeof revisionId === "string") {
    try {
      await lessons.bringBack(accountId, lessonId, revisionId);
    } catch (error) {
      if (
        error instanceof StaleRevisionError ||
        error instanceof DeletedLessonError
      )
        return false;
      throw error;
    }
  }
  const tags = field(first("tags"), "tags");
  if (Array.isArray(tags)) {
    const before = tags.map(String);
    const add = before.filter((tag) => !standing.tags.includes(tag));
    const remove = standing.tags.filter((tag) => !before.includes(tag));
    if (add.length || remove.length) {
      await lessons.setTags(accountId, [lessonId], { add, remove });
    }
  }
  const archived = field(first("archive"), "archived");
  if (typeof archived === "boolean" && archived !== standing.archived) {
    await lessons.setArchived(accountId, [lessonId], archived);
  }
  return true;
}

/** What a row of the log says of a comment's thread: the reply it added, and whether it was settled before and after. */
export interface ThreadBefore {
  replyId: string | null;
  settled: Settled | null;
  then: Settled | null;
}

function same(a: Settled | null, b: Settled | null): boolean {
  return a?.at === b?.at && a?.by === b?.by;
}

/**
 * Take the replies of these changes, oldest first, out of a thread. Whether it is settled goes back too,
 * unless somebody else decided that since.
 */
async function putBackThread(
  { comments }: Repositories,
  accountId: string,
  commentId: string,
  changes: LoggedChange[],
): Promise<boolean> {
  const thread = await comments.find(accountId, commentId);
  if (!thread) return true;
  let settled = standing(thread);
  for (const { before, changedAt } of [...changes].reverse()) {
    const was = before as ThreadBefore;
    // A thread that is open may be so because the learner wrote in it since.
    const kept =
      was.then === null &&
      thread.replies.some(
        (reply) => reply.from === "learner" && reply.changedAt > changedAt,
      );
    if (same(settled, was.then) && !kept) {
      settled = was.settled;
    }
    if (was.replyId) {
      await comments.removeReply(accountId, commentId, was.replyId);
    }
  }
  if (!same(settled, standing(thread))) {
    await comments.settle(accountId, commentId, settled, null);
  }
  return true;
}

/** What a row of the log says of a note: the wording it added, or null when it retired the note. */
export interface NoteBefore {
  wordingId: string | null;
}

/** Take the wordings of these changes, oldest first, out of a note, and bring back what they retired. */
async function putBackNote(
  { notes }: Repositories,
  accountId: string,
  noteId: string,
  changes: LoggedChange[],
): Promise<boolean> {
  for (const { before } of [...changes].reverse()) {
    const { wordingId } = before as NoteBefore;
    if (wordingId) await notes.takeBack(accountId, noteId, wordingId);
    else await notes.standAgain(accountId, noteId);
  }
  return true;
}

/** What puts back the subject of this change. */
function backFor(change: LoggedChange) {
  if (change.lessonId) return putBack;
  return isNoteChange(change) ? putBackNote : putBackThread;
}

/** Undo what one label changed since a time. Answers how much went back and how much is left to do. */
export async function undoChanges(
  repositories: Repositories,
  accountId: string,
  labelId: string,
  since: number,
): Promise<{ undone: number; failed: number; left: number }> {
  const { agents } = repositories;
  const changed = new Map<string, LoggedChange[]>();
  for (const change of await agents.changes(accountId, labelId, since)) {
    const id = change.lessonId ?? change.subjectId;
    if (!id) continue;
    const list = changed.get(id);
    if (list) list.push(change);
    else changed.set(id, [change]);
  }
  const all = [...changed];
  const batch = all.slice(0, UNDO_BATCH);
  let undone = 0;
  for (let start = 0; start < batch.length; start += AT_ONCE) {
    const results = await Promise.all(
      batch.slice(start, start + AT_ONCE).map(async ([id, changes]) => {
        const back = await backFor(changes[0])(
          repositories,
          accountId,
          id,
          changes,
        );
        if (back) await agents.markUndone(changes.map(({ id }) => id));
        return back;
      }),
    );
    undone += results.filter(Boolean).length;
  }
  return {
    undone,
    failed: batch.length - undone,
    left: all.length - batch.length,
  };
}
