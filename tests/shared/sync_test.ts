// The shared sync rules: union by ID, frontier-first checkpoint selection, and the tie breaker for
// equal frontiers. Pure, so the browser and the server agree on every answer here.
import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { DEMO_LESSON as lesson } from "../support/demo-lesson.ts";
import { reduceProgress } from "../../src/shared/learning/progress.js";
import {
  compareCheckpointEvents,
  frontierCount,
  missingFrom,
  selectCheckpoint,
  unionById,
} from "../../src/shared/learning/sync.js";

const REVISION = lesson.revisionId;

function learning(
  id: string,
  type: string,
  data: Record<string, unknown> = {},
): Record<string, unknown> & {
  id: string;
  type: string;
  lessonRevisionId: string;
  epoch: number;
  occurredAt: string;
} {
  return {
    id,
    type,
    lessonRevisionId: REVISION,
    epoch: 0,
    occurredAt: "2026-09-22T10:00:00.000Z",
    ...data,
  };
}

function checkpoint(
  id: string,
  occurredAt: string,
  frontier: string[],
  marker: string,
) {
  return {
    id,
    type: "navigation_checkpointed",
    lessonRevisionId: REVISION,
    epoch: 0,
    occurredAt,
    checkpoint: { screen: "card", marker, learningEventFrontier: frontier },
  };
}

test("union by id keeps one copy of each event and the first copy seen", () => {
  const local = [
    learning("a", "lesson_started"),
    learning("b", "card_seen", { cardId: "x", from: "local" }),
  ];
  const remote = [
    learning("b", "card_seen", { cardId: "x", from: "remote" }),
    learning("c", "card_seen", { cardId: "y" }),
  ];
  const union = unionById(local, remote);
  expect(union.map((event) => event.id)).toStrictEqual(["a", "b", "c"]);
  expect(union[1].from).toStrictEqual("local");
  expect(missingFrom(local, remote).map((event) => event.id)).toStrictEqual([
    "c",
  ]);
});

test("progress reduces to the same state whatever order the events arrive in", () => {
  const cards = lesson.concepts[0].cards.map((card, index) =>
    learning(`card-${index}`, "card_seen", {
      cardId: card.id,
      conceptId: lesson.concepts[0].id,
    }),
  );
  const wrapUp = learning("wrap", "question_answered", {
    flowKind: "wrap_up",
    conceptId: lesson.concepts[1].id,
    correct: true,
  });
  const inOrder = [learning("start", "lesson_started"), ...cards, wrapUp];
  const reversed = [...inOrder].reverse();
  const shuffledOnce = [
    wrapUp,
    cards[1],
    learning("start", "lesson_started"),
    cards[0],
    ...cards.slice(2),
  ];
  const expected = reduceProgress(lesson, inOrder);
  for (const order of [reversed, shuffledOnce]) {
    const actual = reduceProgress(lesson, order);
    expect(actual.state).toStrictEqual(expected.state);
    expect([...actual.cardsSeen].sort()).toStrictEqual(
      [...expected.cardsSeen].sort(),
    );
    expect([...actual.learnedConcepts]).toStrictEqual([
      ...expected.learnedConcepts,
    ]);
    expect(actual.conceptStates).toStrictEqual(expected.conceptStates);
  }
});

test("a checkpoint's frontier counts only learning events the union has accepted", () => {
  const accepted = new Set(["a", "b"]);
  expect(
    frontierCount(
      checkpoint("c1", "2026-09-22T10:00:00.000Z", ["a", "b", "unknown"], "x"),
      accepted,
    ),
  ).toStrictEqual(2);
  expect(
    frontierCount(
      {
        ...checkpoint("c2", "2026-09-22T10:00:00.000Z", [], "y"),
        checkpoint: null,
      },
      accepted,
    ),
  ).toStrictEqual(0);
});

test("a checkpoint that depends on less accepted evidence never replaces one that depends on more, however late or recent", () => {
  const evidence = [
    learning("a", "lesson_started"),
    learning("b", "card_seen"),
    learning("c", "card_seen"),
  ];
  const fuller = checkpoint(
    "full",
    "2026-09-22T10:00:00.000Z",
    ["a", "b", "c"],
    "ahead",
  );
  const staleButLater = checkpoint(
    "stale",
    "2026-09-22T11:00:00.000Z",
    ["a"],
    "behind",
  );
  expect(
    selectCheckpoint([fuller, staleButLater], evidence)?.marker,
  ).toStrictEqual("ahead");
  expect(
    selectCheckpoint([staleButLater, fuller], evidence)?.marker,
  ).toStrictEqual("ahead");
  // A frontier that names evidence nobody has accepted counts for nothing.
  const bluffing = checkpoint(
    "bluff",
    "2026-09-22T12:00:00.000Z",
    ["a", "ghost-1", "ghost-2", "ghost-3"],
    "bluff",
  );
  expect(selectCheckpoint([fuller, bluffing], evidence)?.marker).toStrictEqual(
    "ahead",
  );
});

test("equal frontiers: the later client clock wins, then the greater id, so both sides agree without either clock alone", () => {
  const evidence = [
    learning("a", "lesson_started"),
    learning("b", "card_seen"),
  ];
  const earlier = checkpoint(
    "id-b",
    "2026-09-22T10:00:00.000Z",
    ["a", "b"],
    "earlier",
  );
  const later = checkpoint(
    "id-a",
    "2026-09-22T10:00:01.000Z",
    ["a", "b"],
    "later",
  );
  expect(selectCheckpoint([earlier, later], evidence)?.marker).toStrictEqual(
    "later",
  );
  expect(selectCheckpoint([later, earlier], evidence)?.marker).toStrictEqual(
    "later",
  );
  const sameClockLow = checkpoint(
    "00000000-0000-4000-8000-000000000001",
    "2026-09-22T10:00:00.000Z",
    ["a", "b"],
    "low",
  );
  const sameClockHigh = checkpoint(
    "00000000-0000-4000-8000-000000000002",
    "2026-09-22T10:00:00.000Z",
    ["a", "b"],
    "high",
  );
  expect(
    selectCheckpoint([sameClockLow, sameClockHigh], evidence)?.marker,
  ).toStrictEqual("high");
  expect(
    selectCheckpoint([sameClockHigh, sameClockLow], evidence)?.marker,
  ).toStrictEqual("high");
  const accepted = new Set(["a", "b"]);
  assert(compareCheckpointEvents(sameClockHigh, sameClockLow, accepted) > 0);
  assert(compareCheckpointEvents(sameClockLow, sameClockHigh, accepted) < 0);
  expect(
    compareCheckpointEvents(sameClockLow, sameClockLow, accepted),
  ).toStrictEqual(0);
});

test("selection ignores other event types and returns null without a checkpoint", () => {
  expect(selectCheckpoint([learning("a", "lesson_started")], [])).toStrictEqual(
    null,
  );
  expect(selectCheckpoint([], [])).toStrictEqual(null);
  const drill = {
    ...checkpoint("d", "2026-09-22T10:00:00.000Z", [], "drill"),
    type: "drill_checkpointed",
  };
  expect(selectCheckpoint([drill], [])).toStrictEqual(null);
});
