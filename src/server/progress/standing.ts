// How far the account got on each lesson, for the shelf, and what a new revision does to that. A
// lesson with events on its newest revision alone is counted by the database. For every other one the
// rule for corrections decides, the same one the browser runs, over the events and the wording of
// each revision that has any.
import type { RevisionEffect, ShelfProgress } from "../../shared/api/v1.d.ts";
import { carry, settledOn } from "../../shared/learning/corrections.js";
import { reduceProgress } from "../../shared/learning/progress.js";
import type { Dependencies } from "../dependencies.ts";
import type { RevisionContent } from "../repositories/lessons.ts";
import type { ProgressSummary } from "../repositories/progress.ts";
import type { SyncEvent } from "./validation.ts";

type Repositories = Pick<Dependencies, "lessons" | "progress">;

/** The content of these revisions, newest first. */
const newestFirst = (contents: RevisionContent[]) =>
  contents
    .sort((a, b) => b.revisionNumber - a.revisionNumber)
    .map(({ content }) => content);

const revisionsOf = (events: SyncEvent[]) =>
  new Set(events.map(({ lessonRevisionId }) => lessonRevisionId));

/** The progress of each of these lessons that the account has a stream for. */
export async function shelfProgress(
  { lessons, progress }: Repositories,
  accountId: string,
  shelf: Array<{ lessonId: string; latestRevisionId: string }>,
): Promise<Map<string, ShelfProgress>> {
  const summaries = new Map(
    (await progress.summaries(accountId)).map((one) => [one.lessonId, one]),
  );
  const found = new Map<string, ShelfProgress>();
  const carried: Array<{ summary: ProgressSummary; latest: string }> = [];
  for (const { lessonId, latestRevisionId: latest } of shelf) {
    const summary = summaries.get(lessonId);
    if (!summary) continue;
    const { epoch, revisions, lastActivityAt } = summary;
    if (revisions.some(({ revisionId }) => revisionId !== latest)) {
      carried.push({ summary, latest });
      continue;
    }
    const [counted] = revisions;
    found.set(lessonId, {
      revisionId: latest,
      epoch,
      started: counted !== undefined,
      cardsSeen: counted?.cardsSeen ?? 0,
      conceptsLearned: counted?.conceptsLearned ?? 0,
      toRedo: 0,
      lastActivityAt,
    });
  }
  if (!carried.length) return found;

  const [evidence, contents] = await Promise.all([
    progress.evidence(
      accountId,
      carried.map(({ summary }) => summary.lessonId),
    ),
    lessons.contents(
      accountId,
      carried.flatMap(({ summary, latest }) => [
        ...new Set([
          latest,
          ...summary.revisions.map(({ revisionId }) => revisionId),
        ]),
      ]),
    ),
  ]);
  const contentsOf = Map.groupBy(contents, ({ lessonId }) => lessonId);
  for (const { summary } of carried) {
    const { lessonId, lessonRevisionId, epoch, lastActivityAt } = summary;
    const events = evidence.get(lessonId) ?? [];
    const revisions = newestFirst(contentsOf.get(lessonId) ?? []);
    // Without one that takes every event, the learner is on the revision the stream names.
    const lesson =
      settledOn(revisions, events) ??
      revisions.find(({ revisionId }) => revisionId === lessonRevisionId) ??
      revisions[0];
    if (!lesson) continue;
    const { events: counted, redo } = carry(
      lesson,
      new Map(revisions.map((one) => [one.revisionId, one])),
      events,
    );
    const { cardsSeen, learnedConcepts } = reduceProgress(lesson, counted);
    found.set(lessonId, {
      revisionId: lesson.revisionId,
      epoch,
      started: true,
      cardsSeen: cardsSeen.size,
      conceptsLearned: learnedConcepts.size,
      toRedo: redo.length,
      lastActivityAt,
    });
  }
  return found;
}

/** What the newest revision of a lesson means for the learner, in the words the agent used. */
export async function effectOf(
  { lessons, progress }: Repositories,
  accountId: string,
  newest: RevisionContent,
): Promise<RevisionEffect> {
  const { lessonId, revisionId } = newest;
  const events =
    (await progress.evidence(accountId, [lessonId])).get(lessonId) ?? [];
  const earlier = await lessons.contents(
    accountId,
    [...revisionsOf(events)].filter((id) => id !== revisionId),
  );
  const revisions = newestFirst([newest, ...earlier]);
  if (settledOn(revisions, events)?.revisionId !== revisionId) {
    return { applies: false, corrected: 0, redo: [] };
  }
  const { redo, corrected } = carry(
    newest.content,
    new Map(revisions.map((one) => [one.revisionId, one])),
    events,
  );
  return {
    applies: true,
    corrected: corrected.length,
    redo: newest.content.concepts
      .filter(({ id }) => redo.includes(id))
      .map(({ title }) => title),
  };
}
