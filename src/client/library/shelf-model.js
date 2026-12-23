// @ts-check
// The Mine shelf as pure data: what the server says the account owns, merged with what this device
// has cached, each Lesson pinned to one revision with its progress derived from local evidence. The
// evidence of every revision counts for the pinned one, as the rule for corrections says.
// No DOM, no IndexedDB, no fetch here, so every rule is unit-tested under Bun.
import { applies, carry } from "../../shared/learning/corrections.js";
import { reduceProgress } from "../../shared/learning/progress.js";
import { evidenceFor, evidenceOf } from "../learning/session.js";

/**
 * @typedef {object} RemoteLesson  One entry of `GET /api/v1/shelf`
 * @property {string} lessonId
 * @property {string} title
 * @property {number} conceptCount
 * @property {string[]} [conceptTitles]
 * @property {number} [cardCount]
 * @property {number} questionCount
 * @property {string} latestRevisionId
 * @property {string[]} [sameAsLatest]
 * @property {number} updatedAt  Milliseconds
 * @property {boolean} [archived]
 * @property {string[]} [tags]
 * @property {number} [deletedAt]  Set when the lesson was deleted
 * @property {string|null} [deletedBy]
 * @property {import("../../shared/api/v1.d.ts").ShelfProgress|null} [progress]
 */

/** @typedef {import("../../shared/learning/progress.js").Progress["state"]} LessonState */

/**
 * @typedef {object} ShelfEntry
 * @property {string} lessonId
 * @property {string} title
 * @property {number} conceptCount
 * @property {number} questionCount
 * @property {string} revisionId       The revision this device opens: pinned by the stream, else the newest known
 * @property {import("../../shared/lessons/types.d.ts").Lesson|null} lesson  The pinned revision's content when cached on this device
 * @property {number} epoch
 * @property {import("../../shared/learning/progress.js").Progress} progress  Reduced from local evidence, as it counts for the pinned revision and epoch
 * @property {LessonState} state       What the card shows: the further of this device's progress and the server's counts
 * @property {number} conceptsLearned  The same, counted in Concepts
 * @property {string[]} conceptTitles  In order, so a search finds a lesson by what it teaches
 * @property {boolean} archived        The learner put it away
 * @property {number|null} deletedAt   When an agent deleted it, or null while it is on the shelf
 * @property {string|null} deletedBy   The name that agent gave
 * @property {string[]} tags           The words it is filed under, in order
 * @property {number} lastActivityAt   When a learning event last happened, or 0 for never
 * @property {string|null} latestRevisionId  The server's newest revision, when the server answered
 * @property {boolean} outdated        The server's newest revision is another lesson than the one the learner started, so they stay
 * @property {number} updatedAt        Sort key, newest first
 */

/** @type {import("../../shared/learning/progress.js").Progress} */
const NOT_STARTED = Object.freeze({
  state: "not_started",
  cardsSeen: new Set(),
  learnedConcepts: new Set(),
  conceptStates: [],
});

/**
 * Build the shelf, newest first, one entry per Lesson.
 * @param {object} input
 * @param {import("../storage/repository.js").CachedRevision[]} input.cached  Every revision on this device
 * @param {RemoteLesson[]|null} input.remote   The server's newest known list, or null for a guest
 * @param {import("../storage/repository.js").ProgressStream[]} input.streams
 * @param {import("../learning/session.js").RecordedEvent[]} input.learningEvents  Every learning event on this device
 * @returns {ShelfEntry[]}
 */
export function buildShelf({
  cached,
  remote,
  streams,
  learningEvents: everyEvent,
}) {
  // Each lesson reads only its own revisions' events, so a long history costs one pass, not one per lesson.
  /** @type {Map<unknown, import("../learning/session.js").RecordedEvent[]>} */
  const eventsByRevision = new Map();
  for (const event of everyEvent) {
    const list = eventsByRevision.get(event.lessonRevisionId);
    if (list) list.push(event);
    else eventsByRevision.set(event.lessonRevisionId, [event]);
  }
  /** @type {Map<string, import("../storage/repository.js").CachedRevision[]>} */
  const byLesson = new Map();
  for (const revision of cached) {
    const list = byLesson.get(revision.lesson.lessonId) ?? [];
    list.push(revision);
    byLesson.set(revision.lesson.lessonId, list);
  }
  const streamByLesson = new Map(streams.map((stream) => [stream.id, stream]));
  const remoteByLesson = new Map(
    (remote ?? []).map((lesson) => [lesson.lessonId, lesson]),
  );
  const lessonIds = new Set([...remoteByLesson.keys(), ...byLesson.keys()]);

  /** @type {ShelfEntry[]} */
  const entries = [];
  for (const lessonId of lessonIds) {
    const revisions = byLesson.get(lessonId) ?? [];
    const stream = streamByLesson.get(lessonId) ?? null;
    const server = remoteByLesson.get(lessonId) ?? null;
    const learningEvents = [
      ...new Set([
        ...revisions.map((revision) => revision.lesson.revisionId),
        ...(stream ? [stream.revisionId] : []),
      ]),
    ].flatMap((revisionId) => eventsByRevision.get(revisionId) ?? []);
    const pinned = pinnedRevision(revisions, stream, server, learningEvents);
    // With nothing recorded here, a lesson another device started opens under that device's epoch.
    const known = server?.progress ?? null;
    const epoch =
      stream?.epoch ??
      (known && known.revisionId === pinned && !learningEvents.length
        ? known.epoch
        : 0);
    const cachedPinned =
      revisions.find((revision) => revision.lesson.revisionId === pinned)
        ?.lesson ?? null;
    const contents = new Map(
      revisions.map(({ lesson }) => [lesson.revisionId, lesson]),
    );
    const evidence = evidenceOf(learningEvents, contents, epoch);
    const progress = cachedPinned
      ? reduceProgress(
          cachedPinned,
          carry(cachedPinned, contents, evidence).events,
        )
      : NOT_STARTED;
    const latestRevisionId = server?.latestRevisionId ?? null;
    const behind = latestRevisionId !== null && latestRevisionId !== pinned;
    const here = known?.epoch === epoch ? known : null;
    // The server has counted for the newest revision already, and this device moves there on opening.
    const corrected =
      behind && here?.started === true && here.revisionId === latestRevisionId;
    const counted = corrected || here?.revisionId === pinned ? here : null;
    const state = corrected
      ? countedState(counted, server)
      : further(progress.state, countedState(counted, server));
    const newest = contents.get(latestRevisionId ?? "");
    const another = newest
      ? !applies(newest, contents, evidence)
      : here?.started === true && here.revisionId !== latestRevisionId;
    const outdated =
      behind &&
      another &&
      !server?.sameAsLatest?.includes(pinned) &&
      state !== "not_started";
    const source = cachedPinned ?? revisions.at(-1)?.lesson ?? null;
    entries.push({
      lessonId,
      title: source?.title ?? server?.title ?? "Untitled lesson",
      conceptCount: source
        ? source.concepts.length
        : (server?.conceptCount ?? 0),
      questionCount: source
        ? source.questions.length
        : (server?.questionCount ?? 0),
      revisionId: pinned,
      lesson: cachedPinned,
      epoch,
      progress,
      state,
      conceptsLearned: Math.max(
        corrected ? 0 : progress.learnedConcepts.size,
        counted?.conceptsLearned ?? 0,
      ),
      conceptTitles:
        source?.concepts.map((concept) => concept.title) ??
        server?.conceptTitles ??
        [],
      archived: server?.archived === true,
      deletedAt: server?.deletedAt ?? null,
      deletedBy: server?.deletedBy ?? null,
      tags: server?.tags ?? [],
      lastActivityAt: Math.max(
        counted?.lastActivityAt ?? 0,
        ...evidence.map((event) => Date.parse(event.occurredAt) || 0),
      ),
      latestRevisionId,
      outdated,
      updatedAt:
        server?.updatedAt ??
        Math.max(
          0,
          ...revisions.map((revision) => Date.parse(revision.cachedAt) || 0),
        ),
    });
  }
  return entries.sort(
    (a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title),
  );
}

/** @type {LessonState[]} */
const ORDER = ["not_started", "in_progress", "seen", "learned"];

/** On one revision progress never moves backward, so of two views the further one is right. @param {LessonState} a @param {LessonState} b */
function further(a, b) {
  return ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b;
}

/**
 * The state the server's counts add up to, for a lesson this device has not replayed. The totals are
 * the newest revision's; opening the lesson replays the events and settles it exactly.
 * @param {import("../../shared/api/v1.d.ts").ShelfProgress|null} counted
 * @param {RemoteLesson|null} server
 * @returns {LessonState}
 */
function countedState(counted, server) {
  if (!counted?.started || !server) return "not_started";
  if (counted.conceptsLearned >= server.conceptCount) return "learned";
  if (server.cardCount && counted.cardsSeen >= server.cardCount) return "seen";
  return "in_progress";
}

/**
 * Which revision of one Lesson this device opens. A stream pins it while progress exists. Without
 * progress the newest revision wins, so an unstarted lesson quietly follows the server. Evidence
 * recorded before streams existed pins the revision it was recorded against. With nothing recorded
 * on this device, a lesson another device started stays on the revision that device pinned.
 * @param {import("../storage/repository.js").CachedRevision[]} revisions
 * @param {import("../storage/repository.js").ProgressStream|null} stream
 * @param {RemoteLesson|null} server
 * @param {import("../learning/session.js").RecordedEvent[]} learningEvents
 * @returns {string}
 */
function pinnedRevision(revisions, stream, server, learningEvents) {
  if (stream) {
    const cached = revisions.find(
      (revision) => revision.lesson.revisionId === stream.revisionId,
    )?.lesson;
    const started = cached
      ? reduceProgress(
          cached,
          evidenceFor(learningEvents, stream.revisionId, stream.epoch),
        ).state !== "not_started"
      : false;
    if (started || !server || server.latestRevisionId === stream.revisionId) {
      return stream.revisionId;
    }
    return server.latestRevisionId;
  }
  const withEvidence = revisions.find(
    (revision) =>
      evidenceFor(learningEvents, revision.lesson.revisionId, 0).length > 0,
  );
  if (withEvidence) return withEvidence.lesson.revisionId;
  if (server?.progress?.started) return server.progress.revisionId;
  if (server) return server.latestRevisionId;
  const newest = [...revisions].sort(
    (a, b) => (Date.parse(b.cachedAt) || 0) - (Date.parse(a.cachedAt) || 0),
  )[0];
  return newest.lesson.revisionId;
}

/**
 * The revision to move to on opening, or null to stay. `lesson` is the server's newest, and `contents`
 * holds every revision with evidence here.
 * @param {ShelfEntry} entry
 * @param {import("../../shared/lessons/types.d.ts").Lesson} lesson
 * @param {ReadonlyMap<string, import("../../shared/lessons/types.d.ts").Lesson>} contents
 * @param {import("../learning/session.js").RecordedEvent[]} learningEvents
 */
export function correctedTo(entry, lesson, contents, learningEvents) {
  if (lesson.revisionId === entry.revisionId) return null;
  const evidence = evidenceOf(learningEvents, contents, entry.epoch);
  return applies(lesson, contents, evidence) ? lesson : null;
}

/**
 * Discard progress on the pinned revision and start the newer one. The epoch advances so evidence
 * written under the old epoch, on this device or on one that was offline, is never read again.
 * Nothing is copied across revisions.
 * @param {import("../storage/repository.js").ProgressStream} stream
 * @param {string} newRevisionId
 * @returns {import("../storage/repository.js").ProgressStream}
 */
export function discardTo(stream, newRevisionId) {
  return { id: stream.id, revisionId: newRevisionId, epoch: stream.epoch + 1 };
}

/**
 * The stream to save when a Lesson is opened: the existing one, or a new pin at epoch 0.
 * @param {import("../storage/repository.js").ProgressStream|undefined} existing
 * @param {ShelfEntry} entry
 * @returns {import("../storage/repository.js").ProgressStream}
 */
export function pinOnOpen(existing, entry) {
  if (existing && existing.revisionId === entry.revisionId) return existing;
  return {
    id: entry.lessonId,
    revisionId: entry.revisionId,
    epoch: existing?.epoch ?? entry.epoch,
  };
}
