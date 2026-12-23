import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { DEMO_LESSON as lesson } from "../support/demo-lesson.ts";
import type { Question } from "../../src/shared/lessons/types.d.ts";
import {
  advanceDrill,
  drillPosition,
  startDrill,
} from "../../src/client/learning/drill-flow.js";
import {
  current,
  currentQuestion,
  enterCorrective,
  leaveCorrective,
  submitAnswer,
} from "../../src/client/learning/flow.js";
import { drillQueue } from "../../src/shared/learning/drill.js";

const run = { seed: 7, runId: "run-1" };

function conceptOf(question: Question) {
  const concept = lesson.concepts.find(
    (candidate) => candidate.id === question.conceptId,
  );
  if (!concept) throw new Error(`No Concept owns Question ${question.id}`);
  return concept;
}

function wrongAnswer(question: Question): string {
  if (question.type === "mcq") {
    const distractor = conceptOf(question).options.find(
      (option) => option.id !== question.key,
    );
    if (!distractor) throw new Error(`No distractor for ${question.id}`);
    return distractor.id;
  }
  return "definitely wrong";
}

test("a drill run starts on the first Question of the seeded order over every Question", () => {
  const flow = startDrill(lesson, run);
  expect(flow.screen).toStrictEqual("question");
  expect(flow.flowKind).toStrictEqual("drill");
  expect(flow.runId).toStrictEqual("run-1");
  expect(flow.queue).toStrictEqual(drillQueue(lesson, 7));
  expect(flow.total).toStrictEqual(lesson.questions.length);
  expect(drillPosition(flow)).toStrictEqual(1);
  expect(current(lesson, flow)?.id).toStrictEqual(flow.queue[0]);
  expect(startDrill(lesson, run).queue).toStrictEqual(flow.queue);
});

test("drill asks each Question once, wrong or not, and ends on the summary", () => {
  let flow = startDrill(lesson, run);
  const asked: string[] = [];
  for (let steps = 0; steps < 50 && flow.screen !== "summary"; steps++) {
    const question = currentQuestion(lesson, flow);
    asked.push(question.id);
    const submitted = submitAnswer(
      lesson,
      flow,
      steps % 2 ? wrongAnswer(question) : null,
      steps % 2 === 0,
    );
    expect(submitted.correct).toStrictEqual(false);
    assert(submitted.flow.feedback);
    expect(submitted.flow.queue, "feedback never auto-advances").toStrictEqual(
      flow.queue,
    );
    flow = advanceDrill(submitted.flow);
    expect(flow.feedback).toStrictEqual(null);
  }
  expect(flow.screen).toStrictEqual("summary");
  expect(flow.queue).toStrictEqual([]);
  expect(asked.length).toStrictEqual(lesson.questions.length);
  expect(new Set(asked).size).toStrictEqual(lesson.questions.length);
});

test("a wrong drill answer carries the belief and the correcting Card, and the detour returns to the same Question", () => {
  let flow = startDrill(lesson, run);
  const index = flow.queue.findIndex(
    (id) =>
      lesson.questions.find((question) => question.id === id)?.type === "mcq",
  );
  flow = { ...flow, queue: flow.queue.slice(index) };
  const question = currentQuestion(lesson, flow);
  assert(question.type === "mcq");
  const distractor = wrongAnswer(question);
  const submitted = submitAnswer(lesson, flow, distractor, false);
  const misconception = conceptOf(question).misconceptions.find(
    (candidate) => candidate.id === question.map[distractor],
  );
  assert(misconception, `${question.id} maps ${distractor} to a misconception`);
  expect(submitted.flow.feedback?.belief).toStrictEqual(
    misconception.statement,
  );
  expect(submitted.flow.feedback?.cardId).toStrictEqual(
    misconception.correctingCardId,
  );
  const detour = enterCorrective(lesson, submitted.flow);
  expect(detour.screen).toStrictEqual("corrective");
  expect(current(lesson, detour)?.id).toStrictEqual(
    misconception.correctingCardId,
  );
  const back = leaveCorrective(detour);
  expect(back.screen).toStrictEqual("question");
  expect(back.queue).toStrictEqual(submitted.flow.queue);
  expect(back.feedback).toStrictEqual(submitted.flow.feedback);
});
