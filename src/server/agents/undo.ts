// Undoing what one label changed. The log keeps what each change replaced, so a lesson goes back to
// how it was before the first of the changes that are undone.
import type { Dependencies } from "../dependencies.ts";
import { DeletedLessonError, StaleRevisionError } from "../errors.ts";
import { field } from "../../shared/json.js";
import type { LoggedChange } from "../repositories/agents.ts";

/** How many lessons one request puts back. The browser asks again while some are left. */
export const UNDO_BATCH = 50;
/** How many lessons are worked on at once. */
const AT_ONCE = 5;

type Repositories = Pick<Dependencies, "agents" | "lessons">;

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

/** Undo what one label changed since a time. Answers how many lessons went back and how many are left to do. */
export async function undoChanges(
  repositories: Repositories,
  accountId: string,
  labelId: string,
  since: number,
): Promise<{ undone: number; failed: number; left: number }> {
  const { agents } = repositories;
  const byLesson = new Map<string, LoggedChange[]>();
  for (const change of await agents.changes(accountId, labelId, since)) {
    if (!change.lessonId) continue;
    const list = byLesson.get(change.lessonId);
    if (list) list.push(change);
    else byLesson.set(change.lessonId, [change]);
  }
  const all = [...byLesson];
  const batch = all.slice(0, UNDO_BATCH);
  let undone = 0;
  for (let start = 0; start < batch.length; start += AT_ONCE) {
    const results = await Promise.all(
      batch.slice(start, start + AT_ONCE).map(async ([lessonId, changes]) => {
        const back = await putBack(repositories, accountId, lessonId, changes);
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
