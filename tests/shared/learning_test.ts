import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import type { McqQuestion } from "../../src/shared/lessons/types.d.ts";
import { DEMO_LESSON as lesson } from "../support/demo-lesson.ts";
import { validateLesson } from "../../src/shared/lessons/lesson.js";
import {
  canonicalize,
  evaluateAnswer,
} from "../../src/shared/learning/evaluate.js";
import { reduceProgress } from "../../src/shared/learning/progress.js";
import { shuffled } from "../../src/shared/learning/shuffle.js";
import { reduceCheckpoint } from "../../src/shared/learning/checkpoint.js";
import {
  advanceCheck,
  advanceWrapUp,
} from "../../src/shared/learning/transitions.js";

test("demo fixture satisfies structural invariants", () =>
  expect(validateLesson(lesson)).toStrictEqual([]));
test("answer evaluation is exact and normalized", () => {
  const [mcq, numeric, short] = lesson.questions;
  assert(mcq.type === "mcq");
  assert(numeric.type === "numeric");
  assert(short.type === "short");
  assert(evaluateAnswer(lesson, mcq, mcq.key));
  assert(!evaluateAnswer(lesson, mcq, "revalidate"));
  assert(!evaluateAnswer(lesson, mcq, "not-an-option"));
  assert(evaluateAnswer(lesson, short, "  THE   AGE HEADER "));
  assert(evaluateAnswer(lesson, short, "age"));
  assert(!evaluateAnswer(lesson, short, "ages"));
  assert(evaluateAnswer(lesson, numeric, "180.0"));
  assert(evaluateAnswer(lesson, numeric, "184"));
  assert(!evaluateAnswer(lesson, numeric, "186"));
  assert(!evaluateAnswer(lesson, numeric, "180 seconds"));
  expect(canonicalize(" A\u00a0 B ")).toStrictEqual("a b");
});
test("MCQ keys point at the shared option set and the key moves across a Concept's MCQs", () => {
  for (const concept of lesson.concepts) {
    expect(concept.options.length).toStrictEqual(3);
    const mcqs = lesson.questions.filter(
      (question): question is McqQuestion =>
        question.conceptId === concept.id && question.type === "mcq",
    );
    for (const question of mcqs) {
      assert(concept.options.some((option) => option.id === question.key));
    }
    assert(
      new Set(mcqs.map((question) => question.key)).size > 1,
      `${concept.title}: the key never moves`,
    );
  }
});
test("progress reducer is monotonic and derives learned", () => {
  const events: Array<{ type: string } & Record<string, unknown>> = [
    {
      type: "lesson_started",
    },
  ];
  expect(reduceProgress(lesson, events).state).toStrictEqual("in_progress");
  for (const c of lesson.concepts) {
    for (const card of c.cards) {
      events.push({ type: "card_seen", cardId: card.id });
    }
  }
  expect(reduceProgress(lesson, events).state).toStrictEqual("seen");
  for (const c of lesson.concepts) {
    events.push({
      type: "question_answered",
      flowKind: "wrap_up",
      correct: true,
      conceptId: c.id,
    });
  }
  expect(reduceProgress(lesson, events).state).toStrictEqual("learned");
});
test("shuffling is stable and seed-sensitive", () => {
  expect(shuffled([1, 2, 3, 4], 99)).toStrictEqual(shuffled([1, 2, 3, 4], 99));
  assert(
    shuffled([1, 2, 3, 4], 99).join() !== shuffled([1, 2, 3, 4], 11).join(),
  );
});
test("checkpoint reconstruction chooses the last immutable checkpoint", () => {
  const events: Array<{
    type: string;
    occurredAt: string;
    checkpoint: Record<string, unknown> | null;
  }> = [
    {
      type: "navigation_checkpointed",
      occurredAt: "2026-01-01T00:00:00Z",
      checkpoint: { screen: "card", cardIndex: 0 },
    },
    {
      type: "navigation_checkpointed",
      occurredAt: "2026-01-01T00:01:00Z",
      checkpoint: { screen: "question", queue: ["q"] },
    },
  ];
  expect(reduceCheckpoint(events)).toStrictEqual({
    screen: "question",
    queue: ["q"],
  });
});
test("Check and Wrap-up transitions preserve their distinct retry rules", () => {
  expect(
    advanceCheck({ queue: ["a", "b", "c"], correct: false, idk: false }).queue,
  ).toStrictEqual(["b", "c"]);
  assert(advanceCheck({ queue: ["a", "b"], correct: false, idk: true }).done);
  expect(
    advanceWrapUp({ queue: ["a", "b"], correct: true, seed: 2 }).queue,
  ).toStrictEqual(["b"]);
  const retry = advanceWrapUp({ queue: ["a", "b"], correct: false, seed: 2 });
  expect(new Set(retry.queue)).toStrictEqual(new Set(["a", "b"]));
  assert(!retry.done);
});
test("a missed Wrap-up Concept is asked last, behind every remaining Concept, for many seeds", () => {
  for (let seed = 0; seed < 50; seed++) {
    const next = advanceWrapUp({
      queue: ["missed", "b", "c", "d"],
      correct: false,
      seed,
    });
    expect(next.queue.at(-1)).toStrictEqual("missed");
    expect(new Set(next.queue.slice(0, 3))).toStrictEqual(
      new Set(["b", "c", "d"]),
    );
    assert(!next.done);
  }
  expect(
    advanceWrapUp({ queue: ["missed", "b"], correct: false, seed: 5 }).queue,
  ).toStrictEqual(["b", "missed"]);
  expect(
    advanceWrapUp({ queue: ["missed"], correct: false, seed: 5 }).queue,
  ).toStrictEqual(["missed"]);
});
