// The shelf as data: server lessons merged with cached revisions without duplicates, newest first,
// each pinned to one revision with progress from local evidence, Outdated only when progress exists
// on an older revision, and a discard that advances the epoch without moving progress.
import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { DEMO_LESSON as fixture } from "../support/demo-lesson.ts";
import {
  buildShelf,
  correctedTo,
  discardTo,
  pinOnOpen,
} from "../../src/client/library/shelf-model.js";
import { evidenceFor } from "../../src/client/learning/session.js";

const LESSON = "lesson-a";
const R1 = "rev-a1";
const R2 = "rev-a2";

function revision(
  lessonId: string,
  revisionId: string,
  title: string,
  cachedAt = "2026-09-20T10:00:00Z",
) {
  return {
    lesson: { ...structuredClone(fixture), lessonId, revisionId, title },
    cachedAt,
  };
}

function remote(
  lessonId: string,
  latestRevisionId: string,
  title: string,
  updatedAt: number,
) {
  return {
    lessonId,
    title,
    conceptCount: 3,
    questionCount: 12,
    latestRevisionId,
    updatedAt,
  };
}

function started(revisionId: string, epoch = 0) {
  return {
    id: crypto.randomUUID(),
    type: "lesson_started",
    lessonRevisionId: revisionId,
    epoch,
    occurredAt: "2026-09-20T10:01:00Z",
  };
}

test("server lessons and cached revisions merge into one entry per Lesson, newest first", () => {
  const shelf = buildShelf({
    cached: [
      revision(LESSON, R1, "Cached and owned"),
      revision(
        "guest-only",
        "rev-g",
        "Only on this device",
        "2026-09-01T00:00:00Z",
      ),
    ],
    remote: [
      remote(
        "server-only",
        "rev-s",
        "Just created",
        Date.parse("2026-09-21T09:00:00Z"),
      ),
      remote(
        LESSON,
        R1,
        "Cached and owned",
        Date.parse("2026-09-10T00:00:00Z"),
      ),
    ],
    streams: [],
    learningEvents: [],
  });
  expect(shelf.map((entry) => entry.lessonId)).toStrictEqual([
    "server-only",
    LESSON,
    "guest-only",
  ]);
  expect(shelf.map((entry) => entry.progress.state)).toStrictEqual([
    "not_started",
    "not_started",
    "not_started",
  ]);
  expect(shelf[0].lesson).toStrictEqual(null);
  expect(shelf[0].revisionId).toStrictEqual("rev-s");
  expect(shelf[0].conceptCount).toStrictEqual(3);
  assert(shelf[1].lesson);
  expect(
    shelf.filter((entry) => entry.lessonId === LESSON).length,
  ).toStrictEqual(1);
});

test("a guest sees only what this device cached, and evidence pins the revision it was recorded against", () => {
  const shelf = buildShelf({
    cached: [
      revision(LESSON, R1, "Old", "2026-09-01T00:00:00Z"),
      revision(LESSON, R2, "New", "2026-09-15T00:00:00Z"),
    ],
    remote: null,
    streams: [],
    learningEvents: [started(R1)],
  });
  expect(shelf.length).toStrictEqual(1);
  expect(shelf[0].revisionId).toStrictEqual(R1);
  expect(shelf[0].progress.state).toStrictEqual("in_progress");
  expect(shelf[0].outdated).toStrictEqual(false);
  expect(shelf[0].latestRevisionId).toStrictEqual(null);
});

test("Outdated appears only when the server's newest revision is another lesson than the one started", () => {
  const input = {
    cached: [revision(LESSON, R1, "Old")],
    // Counted for the old revision: the newest one lacks a Concept that was started.
    remote: [{ ...remote(LESSON, R2, "New", 10), progress: counted(R1) }],
    streams: [{ id: LESSON, revisionId: R1, epoch: 0 }],
    learningEvents: [started(R1)],
  };
  const [withProgress] = buildShelf(input);
  expect(withProgress.outdated).toStrictEqual(true);
  expect(
    withProgress.revisionId,
    "progress stays pinned to the old revision",
  ).toStrictEqual(R1);
  expect(withProgress.title).toStrictEqual("Old");

  const [unstarted] = buildShelf({ ...input, learningEvents: [] });
  expect(unstarted.outdated).toStrictEqual(false);
  expect(
    unstarted.revisionId,
    "an unstarted lesson follows the server to the newest revision",
  ).toStrictEqual(R2);
  expect(
    unstarted.lesson,
    "the newest revision is not cached yet",
  ).toStrictEqual(null);
});

test("a corrected lesson is not outdated, and counts as the server says until this device has moved", () => {
  const [first] = revision(LESSON, R1, "Old").lesson.concepts;
  const seen = first.cards.map((card) => ({
    ...started(R1),
    type: "card_seen",
    conceptId: first.id,
    cardId: card.id,
  }));
  const input = {
    cached: [revision(LESSON, R1, "Old")],
    remote: [remote(LESSON, R2, "New", 10)],
    streams: [{ id: LESSON, revisionId: R1, epoch: 0 }],
    learningEvents: [started(R1), ...seen],
  };
  // The server has not counted this device's events yet, so nothing is known: not outdated.
  expect(buildShelf(input)[0]).toMatchObject({
    revisionId: R1,
    outdated: false,
    state: "in_progress",
  });
  const progress = counted(R2, { conceptsLearned: 1, toRedo: 1 });
  expect(
    buildShelf({
      ...input,
      remote: [{ ...remote(LESSON, R2, "New", 10), progress }],
    })[0],
  ).toMatchObject({ outdated: false, conceptsLearned: 1 });

  // Moved: the pin and the content are the newest, and what was read before still counts.
  const newest = revision(LESSON, R2, "New");
  const [moved] = buildShelf({
    ...input,
    cached: [...input.cached, newest],
    streams: [{ id: LESSON, revisionId: R2, epoch: 0 }],
  });
  expect(moved).toMatchObject({ revisionId: R2, title: "New" });
  expect(moved.progress.cardsSeen.size).toBe(first.cards.length);

  // The newest is on the device and lacks the started Concept: the learner stays.
  const another = structuredClone(newest);
  another.lesson.concepts.shift();
  expect(
    buildShelf({ ...input, cached: [...input.cached, another] })[0],
  ).toMatchObject({ revisionId: R1, outdated: true });
  const contents = (lesson: typeof newest.lesson) =>
    new Map([input.cached[0].lesson, lesson].map((it) => [it.revisionId, it]));
  const [entry] = buildShelf(input);
  const to = (lesson: typeof newest.lesson) =>
    correctedTo(entry, lesson, contents(lesson), input.learningEvents);
  expect(to(newest.lesson)).toBe(newest.lesson);
  expect(to(another.lesson)).toBeNull();
});

test("evidence from another epoch or revision never counts", () => {
  const events = [started(R1, 0), started(R2, 0), started(R2, 1)];
  expect(evidenceFor(events, R2, 1).length).toStrictEqual(1);
  expect(evidenceFor(events, R1, 1).length).toStrictEqual(0);
  const [entry] = buildShelf({
    cached: [revision(LESSON, R1, "Old"), revision(LESSON, R2, "New")],
    remote: [remote(LESSON, R2, "New", 10)],
    streams: [{ id: LESSON, revisionId: R2, epoch: 1 }],
    learningEvents: [started(R1, 0)],
  });
  expect(entry.revisionId).toStrictEqual(R2);
  expect(entry.progress.state).toStrictEqual("not_started");
  expect(entry.outdated).toStrictEqual(false);
});

test("discarding advances the epoch and repins; opening pins at the current epoch", () => {
  const stream = { id: LESSON, revisionId: R1, epoch: 3 };
  expect(discardTo(stream, R2)).toStrictEqual({
    id: LESSON,
    revisionId: R2,
    epoch: 4,
  });
  const [entry] = buildShelf({
    cached: [revision(LESSON, R1, "Old")],
    remote: null,
    streams: [],
    learningEvents: [],
  });
  expect(pinOnOpen(undefined, entry)).toStrictEqual({
    id: LESSON,
    revisionId: R1,
    epoch: 0,
  });
  expect(pinOnOpen(stream, { ...entry, revisionId: R1 })).toStrictEqual(stream);
  expect(
    pinOnOpen(
      { id: LESSON, revisionId: R1, epoch: 2 },
      {
        ...entry,
        revisionId: R2,
      },
    ),
  ).toStrictEqual({ id: LESSON, revisionId: R2, epoch: 2 });
});

test("an empty device and no server answer is an empty shelf, not an error", () => {
  expect(
    buildShelf({ cached: [], remote: null, streams: [], learningEvents: [] }),
  ).toStrictEqual([]);
});

const counted = (
  revisionId: string,
  more: Partial<{
    epoch: number;
    started: boolean;
    cardsSeen: number;
    conceptsLearned: number;
    toRedo: number;
  }> = {},
) => ({
  revisionId,
  epoch: 0,
  started: true,
  cardsSeen: 1,
  conceptsLearned: 0,
  toRedo: 0,
  lastActivityAt: 7,
  ...more,
});

test("a lesson never opened on this device shows the server's progress and opens where the other device is", () => {
  const cards = fixture.concepts.flatMap((concept) => concept.cards).length;
  const shelf = (progress: ReturnType<typeof counted> | null) =>
    buildShelf({
      cached: [],
      remote: [
        { ...remote(LESSON, R2, "Elsewhere", 1), cardCount: cards, progress },
      ],
      streams: [],
      learningEvents: [],
    })[0];
  expect(shelf(null).state).toBe("not_started");
  expect(shelf(counted(R2)).state).toBe("in_progress");
  expect(shelf(counted(R2)).lastActivityAt).toBe(7);
  expect(shelf(counted(R2, { cardsSeen: cards })).state).toBe("seen");
  const learned = shelf(counted(R2, { conceptsLearned: 3 }));
  expect(learned.state).toBe("learned");
  expect(learned.conceptsLearned).toBe(3);

  // Started on the older revision: that revision is pinned, and the newer one makes it Outdated.
  const older = shelf(counted(R1, { epoch: 2 }));
  expect(older.revisionId).toBe(R1);
  expect(older.epoch).toBe(2);
  expect(older.outdated).toBe(true);

  // Discarded elsewhere and not started again: the newest revision, under the new epoch.
  const discarded = shelf(
    counted(R2, { epoch: 3, started: false, cardsSeen: 0 }),
  );
  expect(discarded.state).toBe("not_started");
  expect(discarded.epoch).toBe(3);
});

test("the server's counts never move this device back, and counts of another epoch are ignored", () => {
  const on = (epoch: number, progress: ReturnType<typeof counted>) =>
    buildShelf({
      cached: [revision(LESSON, R1, "Here")],
      remote: [{ ...remote(LESSON, R1, "Here", 1), cardCount: 7, progress }],
      streams: [{ id: LESSON, revisionId: R1, epoch }],
      learningEvents: [started(R1, epoch)],
    })[0];
  expect(on(0, counted(R1, { started: false, cardsSeen: 0 })).state).toBe(
    "in_progress",
  );
  expect(on(0, counted(R1, { conceptsLearned: 3 })).state).toBe("learned");
  expect(on(1, counted(R1, { conceptsLearned: 3 })).state).toBe("in_progress");
});

test("archived follows the server, and Concept names come from either side", () => {
  const [entry] = buildShelf({
    cached: [],
    remote: [
      {
        ...remote(LESSON, R1, "Away", 1),
        archived: true,
        conceptTitles: ["One"],
      },
    ],
    streams: [],
    learningEvents: [],
  });
  expect(entry.archived).toBe(true);
  expect(entry.conceptTitles).toEqual(["One"]);
});

test("a lesson the server deleted stays known on a device that has it, with its progress", () => {
  const [entry] = buildShelf({
    cached: [revision(LESSON, R1, "Deleted elsewhere")],
    remote: [
      {
        ...remote(LESSON, R1, "Deleted elsewhere", 1000),
        deletedAt: 5000,
        deletedBy: "claude-code",
      },
    ],
    streams: [{ id: LESSON, revisionId: R1, epoch: 0 }],
    learningEvents: [started(R1)],
  });
  expect(entry).toMatchObject({
    deletedAt: 5000,
    deletedBy: "claude-code",
    state: "in_progress",
  });
});

test("after an undo, progress on the original revision is not outdated", () => {
  const build = (sameAsLatest: string[]) =>
    buildShelf({
      cached: [revision(LESSON, R1, "Undone")],
      remote: [
        {
          ...remote(LESSON, R2, "Undone", 1000),
          sameAsLatest,
          progress: counted(R1),
        },
      ],
      streams: [{ id: LESSON, revisionId: R1, epoch: 0 }],
      learningEvents: [started(R1)],
    })[0];
  expect(build([R1])).toMatchObject({ revisionId: R1, outdated: false });
  expect(build([])).toMatchObject({ revisionId: R1, outdated: true });
});
