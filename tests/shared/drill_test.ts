import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { DEMO_LESSON as lesson } from "../support/demo-lesson.ts";
import {
  describeOutcome,
  DRILL_ANSWERED,
  DRILL_CHECKPOINTED,
  drillQueue,
  reduceDrill,
  reduceDrillCheckpoint,
} from "../../src/shared/learning/drill.js";
import { reduceCheckpoint } from "../../src/shared/learning/checkpoint.js";
import { reduceProgress } from "../../src/shared/learning/progress.js";

const all = lesson.questions.map((question) => question.id);

test("the drill queue holds every Question in every Pool exactly once, reserved ones included", () => {
  for (let seed = 0; seed < 50; seed++) {
    const queue = drillQueue(lesson, seed);
    expect(queue.length).toStrictEqual(all.length);
    expect(new Set(queue)).toStrictEqual(new Set(all));
    assert(
      lesson.questions
        .filter((question) => question.reserved)
        .every((question) => queue.includes(question.id)),
    );
  }
});

test("the drill order is fixed by the seed and differs between seeds", () => {
  expect(drillQueue(lesson, 41)).toStrictEqual(drillQueue(lesson, 41));
  assert(drillQueue(lesson, 41).join() !== drillQueue(lesson, 42).join());
});

test("the drill checkpoint replays from the drill stream and a null checkpoint ends the run", () => {
  const events: Array<{
    type: string;
    occurredAt: string;
    checkpoint: Record<string, unknown> | null;
  }> = [
    {
      type: DRILL_CHECKPOINTED,
      occurredAt: "2026-01-01T00:00:00Z",
      checkpoint: { screen: "question", queue: ["a", "b"] },
    },
    {
      type: "navigation_checkpointed",
      occurredAt: "2026-01-01T00:05:00Z",
      checkpoint: { screen: "card", cardIndex: 2 },
    },
    {
      type: DRILL_CHECKPOINTED,
      occurredAt: "2026-01-01T00:01:00Z",
      checkpoint: { screen: "question", queue: ["b"] },
    },
  ];
  expect(reduceDrillCheckpoint(events)).toStrictEqual({
    screen: "question",
    queue: ["b"],
  });
  expect(reduceCheckpoint(events)).toStrictEqual({
    screen: "card",
    cardIndex: 2,
  });
  events.push({
    type: DRILL_CHECKPOINTED,
    occurredAt: "2026-01-01T00:02:00Z",
    checkpoint: null,
  });
  expect(reduceDrillCheckpoint(events)).toStrictEqual(null);
});

test("drill outcomes describe each Concept for one run without a score", () => {
  const [first, second] = lesson.concepts;
  const firstQuestions = lesson.questions.filter(
    (question) => question.conceptId === first.id,
  );
  const events = [
    {
      type: DRILL_ANSWERED,
      runId: "run",
      conceptId: first.id,
      questionId: firstQuestions[0].id,
      correct: true,
      idk: false,
    },
    {
      type: DRILL_ANSWERED,
      runId: "run",
      conceptId: first.id,
      questionId: firstQuestions[1].id,
      correct: false,
      idk: false,
    },
    {
      type: DRILL_ANSWERED,
      runId: "run",
      conceptId: first.id,
      questionId: firstQuestions[2].id,
      correct: false,
      idk: true,
    },
    {
      type: DRILL_ANSWERED,
      runId: "other",
      conceptId: second.id,
      questionId: "x",
      correct: true,
      idk: false,
    },
  ];
  const outcomes = reduceDrill(lesson, events, "run");
  expect(outcomes.length).toStrictEqual(lesson.concepts.length);
  expect(outcomes[0]).toStrictEqual({
    id: first.id,
    title: first.title,
    questions: firstQuestions.length,
    asked: 3,
    retrieved: 1,
    missed: 1,
    unknown: 1,
  });
  expect(outcomes[1].asked).toStrictEqual(0);
  expect(describeOutcome(outcomes[0])).toStrictEqual(
    "3 questions · 1 retrieved, 1 missed, 1 unknown",
  );
  expect(describeOutcome(outcomes[1])).toStrictEqual("Not reached");
  for (const outcome of outcomes) {
    assert(!/score|%/i.test(describeOutcome(outcome)));
  }
});

test("drill answers never move learning progress", () => {
  const events = lesson.questions.map((question) => ({
    type: DRILL_ANSWERED,
    runId: "run",
    conceptId: question.conceptId,
    questionId: question.id,
    correct: true,
    idk: false,
  }));
  expect(reduceProgress(lesson, events).state).toStrictEqual("not_started");
  expect(reduceProgress(lesson, events).learnedConcepts.size).toStrictEqual(0);
});
