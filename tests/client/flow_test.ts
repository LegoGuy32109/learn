import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { DEMO_LESSON as lesson } from "../support/demo-lesson.ts";
import type {
  McqQuestion,
  Question,
} from "../../src/shared/lessons/types.d.ts";
import {
  activeConcept,
  advance,
  atFirstCard,
  buildFeedback,
  cardsFlow,
  continueFromCard,
  current,
  currentQuestion,
  enterCorrective,
  initialFlow,
  leaveCorrective,
  leavesShellOnBack,
  startWrapUp,
  stepBack,
  submitAnswer,
  wrapUpQuestionId,
} from "../../src/client/learning/flow.js";
import { poolQuestions } from "../../src/shared/lessons/lesson.js";

const attempt = { seed: 7, attemptId: "attempt-1" };
const firstConcept = lesson.concepts[0];

function afterFirstConcept() {
  let flow = initialFlow();
  for (let index = 0; index < firstConcept.cards.length; index++) {
    flow = continueFromCard(lesson, flow, attempt);
  }
  return flow;
}

function questionById(id: string): Question {
  const question = lesson.questions.find((question) => question.id === id);
  if (!question) throw new Error(`No Question ${id}`);
  return question;
}

function conceptOf(question: Question) {
  const concept = lesson.concepts.find(
    (concept) => concept.id === question.conceptId,
  );
  if (!concept) throw new Error(`No Concept owns Question ${question.id}`);
  return concept;
}

function correctAnswer(question: Question): string {
  if (question.type === "mcq") return question.key;
  return String(question.answer);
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

test("Continue walks every Card, then opens a shuffled Check over the drawable Questions only", () => {
  let flow = initialFlow();
  assert(atFirstCard(flow));
  expect(current(lesson, flow)?.id).toStrictEqual(firstConcept.cards[0].id);
  flow = continueFromCard(lesson, flow, attempt);
  expect(flow.cardIndex).toStrictEqual(1);
  assert(!atFirstCard(flow));
  flow = afterFirstConcept();
  expect(flow.screen).toStrictEqual("question");
  expect(flow.flowKind).toStrictEqual("check");
  expect(flow.attemptId).toStrictEqual("attempt-1");
  const drawable = poolQuestions(lesson, firstConcept.id, "drawable").map(
    (question) => question.id,
  );
  const reserved = poolQuestions(lesson, firstConcept.id, "reserved").map(
    (question) => question.id,
  );
  expect(new Set(flow.queue)).toStrictEqual(new Set(drawable));
  assert(reserved.length >= 1);
  for (const id of reserved) {
    assert(!flow.queue.includes(id), "a Check drew a reserved Question");
  }
  expect(flow.queue).toStrictEqual(afterFirstConcept().queue);
  expect(activeConcept(lesson, flow).id).toStrictEqual(firstConcept.id);
});

test("the Check never draws a reserved Question for any seed or Concept", () => {
  for (const [conceptIndex, concept] of lesson.concepts.entries()) {
    const reserved = new Set(
      poolQuestions(lesson, concept.id, "reserved").map(
        (question) => question.id,
      ),
    );
    for (let seed = 0; seed < 50; seed++) {
      let flow = { ...initialFlow(), conceptIndex };
      for (let index = 0; index < concept.cards.length; index++) {
        flow = continueFromCard(lesson, flow, { seed, attemptId: `s${seed}` });
      }
      expect(flow.flowKind).toStrictEqual("check");
      for (const id of flow.queue) assert(!reserved.has(id));
      expect(flow.queue.length).toStrictEqual(
        poolQuestions(lesson, concept.id, "drawable").length,
      );
    }
  }
});

test("the Wrap-up draws a reserved Question for every Concept, so it is one the Checks never showed", () => {
  for (let seed = 0; seed < 50; seed++) {
    const flow = startWrapUp(lesson, { seed, attemptId: `w${seed}` });
    expect(flow.queue.length).toStrictEqual(lesson.concepts.length);
    for (const [index, concept] of lesson.concepts.entries()) {
      const question = questionById(flow.queue[index]);
      expect(question.conceptId).toStrictEqual(concept.id);
      expect(question.reserved).toStrictEqual(true);
      expect(wrapUpQuestionId(lesson, concept, seed + index)).toStrictEqual(
        question.id,
      );
    }
  }
});

test("a Pool without a reserved Question falls back to any Question so the Wrap-up still asks", () => {
  const unreserved = structuredClone(lesson);
  for (const question of unreserved.questions) question.reserved = false;
  const flow = startWrapUp(unreserved, attempt);
  expect(flow.queue.length).toStrictEqual(unreserved.concepts.length);
});

test("a wrong Check answer offers another Question; the last one moves to the next Concept", () => {
  let flow = afterFirstConcept();
  const total = flow.queue.length;
  for (let remaining = total; remaining > 1; remaining--) {
    const submitted = submitAnswer(
      lesson,
      flow,
      wrongAnswer(currentQuestion(lesson, flow)),
      false,
    );
    expect(submitted.correct).toStrictEqual(false);
    expect(submitted.flow.feedback?.correct).toStrictEqual(false);
    flow = advance(lesson, submitted.flow, attempt);
    expect(flow.queue.length).toStrictEqual(remaining - 1);
    expect(flow.feedback).toStrictEqual(null);
  }
  flow = advance(
    lesson,
    submitAnswer(
      lesson,
      flow,
      wrongAnswer(currentQuestion(lesson, flow)),
      false,
    ).flow,
    attempt,
  );
  expect(flow.screen).toStrictEqual("card");
  expect(flow.conceptIndex).toStrictEqual(1);
  expect(flow.cardIndex).toStrictEqual(0);
});

test("a chosen distractor names the belief behind it and the Card in the same Concept that corrects it", () => {
  for (const question of lesson.questions.filter(
    (candidate): candidate is McqQuestion => candidate.type === "mcq",
  )) {
    const concept = conceptOf(question);
    for (const option of concept.options) {
      const feedback = buildFeedback(
        lesson,
        question,
        option.id,
        false,
        option.id === question.key,
      );
      expect(feedback.text).toStrictEqual(question.feedback[option.id]);
      if (option.id === question.key) {
        assert(feedback.correct);
        expect(feedback.belief).toStrictEqual(null);
        expect(feedback.cardId).toStrictEqual(null);
        continue;
      }
      const misconception = concept.misconceptions.find(
        (candidate) => candidate.id === question.map[option.id],
      );
      assert(
        misconception,
        `${question.id} maps ${option.id} to a real misconception`,
      );
      expect(feedback.belief).toStrictEqual(misconception.statement);
      expect(feedback.cardId).toStrictEqual(misconception.correctingCardId);
      assert(
        concept.cards.some((card) => card.id === feedback.cardId),
        "the correcting Card is in the same Concept",
      );
    }
  }
});

test("numeric and short answers carry the Question feedback and the Question's correcting Card", () => {
  for (const question of lesson.questions.filter(
    (candidate) => candidate.type !== "mcq",
  )) {
    const right = buildFeedback(
      lesson,
      question,
      correctAnswer(question),
      false,
      true,
    );
    expect(right).toStrictEqual({
      correct: true,
      idk: false,
      text: question.feedback,
      belief: null,
      cardId: null,
      about: true,
    });
    const wrong = buildFeedback(lesson, question, "nope", false, false);
    expect(wrong.belief).toStrictEqual(null);
    expect(wrong.cardId).toStrictEqual(question.correctingCardId);
    expect(wrong.text).toStrictEqual(question.feedback);
  }
});

test("correct feedback never auto-advances and keeps the key's feedback", () => {
  const flow = afterFirstConcept();
  const question = currentQuestion(lesson, flow);
  const submitted = submitAnswer(lesson, flow, correctAnswer(question), false);
  assert(submitted.correct);
  expect(submitted.flow.screen).toStrictEqual("question");
  expect(submitted.flow.queue).toStrictEqual(flow.queue);
  expect(submitted.flow.feedback?.text).toStrictEqual(
    question.type === "mcq"
      ? question.feedback[question.key]
      : question.feedback,
  );
});

test("I don't know ends the Check, names the answer, and points at the correcting Card", () => {
  const flow = afterFirstConcept();
  const submitted = submitAnswer(lesson, flow, null, true);
  expect(submitted.correct).toStrictEqual(false);
  assert(submitted.flow.feedback?.idk);
  assert(submitted.flow.feedback?.text.startsWith("The answer is"));
  expect(submitted.flow.feedback?.cardId).toStrictEqual(
    submitted.question.correctingCardId,
  );
  const detour = enterCorrective(lesson, submitted.flow);
  expect(detour.screen).toStrictEqual("corrective");
  expect(current(lesson, detour)?.id).toStrictEqual(
    submitted.question.correctingCardId,
  );
  const back = leaveCorrective(detour);
  expect(back.screen).toStrictEqual("question");
  expect(back.queue).toStrictEqual(submitted.flow.queue);
  expect(back.detour).toStrictEqual(null);
  expect(advance(lesson, submitted.flow, attempt).conceptIndex).toStrictEqual(
    1,
  );
});

test("the corrective detour opens the misconception's Card for a chosen distractor", () => {
  const flow = afterFirstConcept();
  const mcqIndex = flow.queue.findIndex(
    (id) => questionById(id).type === "mcq",
  );
  const positioned = { ...flow, queue: flow.queue.slice(mcqIndex) };
  const question = currentQuestion(lesson, positioned);
  assert(question.type === "mcq");
  const distractor = wrongAnswer(question);
  const submitted = submitAnswer(lesson, positioned, distractor, false);
  const misconception = conceptOf(question).misconceptions.find(
    (candidate) => candidate.id === question.map[distractor],
  );
  const detour = enterCorrective(lesson, submitted.flow);
  expect(current(lesson, detour)?.id).toStrictEqual(
    misconception?.correctingCardId,
  );
});

test("the Wrap-up asks one Question per Concept, retries misses, and finishes on the summary", () => {
  let flow = startWrapUp(lesson, attempt);
  expect(flow.flowKind).toStrictEqual("wrap_up");
  expect(flow.queue.length).toStrictEqual(lesson.concepts.length);
  expect(flow.wrapTotal).toStrictEqual(lesson.concepts.length);
  const concepts = flow.queue.map((id) => questionById(id).conceptId);
  expect(concepts).toStrictEqual(lesson.concepts.map((concept) => concept.id));
  const missed = flow.queue[0];
  flow = advance(
    lesson,
    submitAnswer(
      lesson,
      flow,
      wrongAnswer(currentQuestion(lesson, flow)),
      false,
    ).flow,
    attempt,
  );
  expect(flow.queue.length).toStrictEqual(lesson.concepts.length);
  assert(flow.queue.includes(missed));
  for (let steps = 0; steps < 10 && flow.screen !== "summary"; steps++) {
    const submitted = submitAnswer(
      lesson,
      flow,
      correctAnswer(currentQuestion(lesson, flow)),
      false,
    );
    assert(submitted.correct);
    flow = advance(lesson, submitted.flow, attempt);
  }
  expect(flow.screen).toStrictEqual("summary");
  expect(flow.queue).toStrictEqual([]);
});

test("Back inspects the previous Card and stays put at the first Card and on the summary", () => {
  const second = continueFromCard(lesson, initialFlow(), attempt);
  expect(stepBack(lesson, second).cardIndex).toStrictEqual(0);
  expect(stepBack(lesson, second).detour).toStrictEqual(null);
  expect(stepBack(lesson, initialFlow())).toStrictEqual(initialFlow());
  assert(leavesShellOnBack(initialFlow()));
  assert(!leavesShellOnBack(second));
  const summary = {
    ...startWrapUp(lesson, attempt),
    screen: "summary" as const,
    queue: [],
  };
  expect(stepBack(lesson, summary)).toStrictEqual(summary);
  assert(leavesShellOnBack(summary));
});

test("Back on a Question looks back at the Concept's last Card, and Continue there returns to the Question", () => {
  const lastCard = firstConcept.cards.length - 1;
  const check = afterFirstConcept();
  const lookedBack = stepBack(lesson, check);
  expect(lookedBack.screen).toStrictEqual("card");
  expect(lookedBack.conceptIndex).toStrictEqual(0);
  expect(lookedBack.cardIndex).toStrictEqual(lastCard);
  expect(current(lesson, lookedBack)?.id).toStrictEqual(
    firstConcept.cards[lastCard].id,
  );
  expect(lookedBack.detour).toStrictEqual(check);
  // Continue on the looked-back Card returns to the same unanswered Question, never a new Check.
  expect(
    continueFromCard(lesson, lookedBack, { seed: 99, attemptId: "other" }),
  ).toStrictEqual(check);
  // Back pages through the Concept's Cards, and Continue walks forward to the Question again.
  const earlier = stepBack(lesson, lookedBack);
  expect(earlier.cardIndex).toStrictEqual(lastCard - 1);
  expect(earlier.detour).toStrictEqual(check);
  expect(
    continueFromCard(
      lesson,
      continueFromCard(lesson, earlier, attempt),
      attempt,
    ),
  ).toStrictEqual(check);
  // Feedback keeps its answer through a look-back.
  const answered = submitAnswer(
    lesson,
    check,
    wrongAnswer(currentQuestion(lesson, check)),
    false,
  ).flow;
  const fromFeedback = stepBack(lesson, answered);
  expect(fromFeedback.screen).toStrictEqual("card");
  expect(continueFromCard(lesson, fromFeedback, attempt)).toStrictEqual(
    answered,
  );
});

test("Back on a correcting Card returns to the Question it interrupted", () => {
  const check = afterFirstConcept();
  const answered = submitAnswer(
    lesson,
    check,
    wrongAnswer(currentQuestion(lesson, check)),
    false,
  ).flow;
  const detour = enterCorrective(lesson, answered);
  expect(stepBack(lesson, detour)).toStrictEqual(answered);
});

test("Back on the first Card of a later Concept looks back at the previous Concept without reversing progress", () => {
  const conceptTwo = cardsFlow(1);
  const lookedBack = stepBack(lesson, conceptTwo);
  expect(lookedBack.screen).toStrictEqual("card");
  expect(lookedBack.conceptIndex).toStrictEqual(0);
  expect(lookedBack.cardIndex).toStrictEqual(firstConcept.cards.length - 1);
  expect(lookedBack.detour).toStrictEqual(conceptTwo);
  expect(continueFromCard(lesson, lookedBack, attempt)).toStrictEqual(
    conceptTwo,
  );
  // A look-back never nests: paging back again keeps the original return point.
  const earlier = stepBack(lesson, lookedBack);
  expect(earlier.detour).toStrictEqual(conceptTwo);
  // The Wrap-up looks back at the Card of the Question's own Concept.
  const wrapUp = startWrapUp(lesson, attempt);
  const question = currentQuestion(lesson, wrapUp);
  const concept = conceptOf(question);
  const fromWrapUp = stepBack(lesson, wrapUp);
  expect(fromWrapUp.conceptIndex).toStrictEqual(
    lesson.concepts.indexOf(concept),
  );
  expect(fromWrapUp.cardIndex).toStrictEqual(concept.cards.length - 1);
  expect(continueFromCard(lesson, fromWrapUp, attempt)).toStrictEqual(wrapUp);
});

test("MCQ option order depends on the Question as well as the seed, and is stable for a reload", async () => {
  const { optionOrder } = await import("../../src/client/learning/views.js");
  const concept = lesson.concepts[0];
  const mcqs = lesson.questions.filter(
    (question): question is McqQuestion =>
      question.conceptId === concept.id && question.type === "mcq",
  );
  assert(mcqs.length > 1);
  const orders = new Set(
    mcqs.map((question) =>
      optionOrder(concept, question, { seed: 7 })
        .map((option) => option.id)
        .join(","),
    ),
  );
  assert(orders.size > 1);
  const again = optionOrder(concept, mcqs[0], { seed: 7 }).map(
    (option) => option.id,
  );
  expect(again).toStrictEqual(
    optionOrder(concept, mcqs[0], { seed: 7 }).map((option) => option.id),
  );
  expect(new Set(again)).toStrictEqual(
    new Set(concept.options.map((option) => option.id)),
  );
});
