// The shelf as data: server lessons merged with cached revisions without duplicates, newest first,
// each pinned to one revision with progress from local evidence, Outdated only when progress exists
// on an older revision, and a discard that advances the epoch without moving progress.
import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { DEMO_LESSON as fixture } from "../support/demo-lesson.ts";
import {
  buildShelf,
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

test("Outdated appears only when progress exists on an older revision than the server's newest", () => {
  const input = {
    cached: [revision(LESSON, R1, "Old")],
    remote: [remote(LESSON, R2, "New", 10)],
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
