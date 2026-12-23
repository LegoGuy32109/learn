// @ts-check
/** @typedef {import("../../shared/lessons/types.js").Card} Card */
/** @typedef {import("../../shared/lessons/types.js").Concept} Concept */
/** @typedef {import("../../shared/lessons/types.js").Lesson} Lesson */
/** @typedef {import("../../shared/lessons/types.js").Question} Question */
// Flow controller: pure transitions over the learner's position in one Lesson Revision.
// Randomness (seeds, attempt IDs) is passed in so every function is deterministic and testable.
import { shuffled } from "../../shared/learning/shuffle.js";
import { evaluateAnswer } from "../../shared/learning/evaluate.js";
import {
  advanceCheck,
  advanceWrapUp,
} from "../../shared/learning/transitions.js";
import { poolQuestions } from "../../shared/lessons/lesson.js";
import { plainAsMarkup } from "../../shared/lessons/markup.js";

/**
 * @typedef {object} Flow
 * @property {"card"|"question"|"corrective"|"summary"} screen
 * @property {number} conceptIndex  Concept being read, or the Concept a Check belongs to
 * @property {number} cardIndex
 * @property {"cards"|"check"|"wrap_up"} flowKind
 * @property {number} seed  Deterministic shuffle seed for the current attempt
 * @property {string} attemptId
 * @property {string[]} queue  Remaining Question IDs; the head is the visible Question
 * @property {number} [wrapTotal]
 * @property {Feedback|null} feedback  Submitted feedback, or null while a Question is unanswered
 * @property {Flow|null} detour  The flow to return to from a correcting Card
 * @property {string[]} [learningEventFrontier]
 */

/** @typedef {{ seed: number, attemptId: string }} Attempt */

/**
 * How far the learner got, which decides where the lesson goes next.
 * @typedef {object} Standing
 * @property {ReadonlySet<string>} cardsSeen
 * @property {ReadonlySet<string>} learnedConcepts
 * @property {readonly string[]} redo  Concepts whose Questions come back after a correction
 */

/**
 * What the screen functions read, so the learning flow and the drill flow share them.
 * @typedef {object} Position
 * @property {string} screen
 * @property {number} conceptIndex
 * @property {number} cardIndex
 * @property {string[]} queue
 * @property {Feedback|null} feedback
 */

/**
 * Feedback for one submitted answer. `belief` is the misconception behind a chosen MCQ distractor.
 * `cardId` is the Card that corrects the answer: the misconception's Card for a distractor, otherwise
 * the Question's own correcting Card. Correct answers carry neither.
 * @typedef {object} Feedback
 * @property {boolean} correct
 * @property {boolean} idk
 * @property {string} text  Authored text: feedback may hold the markup in `markup.js`
 * @property {string|null} belief
 * @property {string|null} cardId
 */

/**
 * Card-reading position at the first Card of one Concept.
 * @param {number} conceptIndex
 * @returns {Flow}
 */
export function cardsFlow(conceptIndex) {
  return {
    screen: "card",
    conceptIndex,
    cardIndex: 0,
    flowKind: "cards",
    seed: 0,
    attemptId: "",
    queue: [],
    feedback: null,
    detour: null,
  };
}

/** @returns {Flow} */
export function initialFlow() {
  return cardsFlow(0);
}

/** @param {{ screen: string }} flow */
export function isCardScreen(flow) {
  return flow.screen === "card" || flow.screen === "corrective";
}

/** @param {Flow} flow */
export function atFirstCard(flow) {
  return (
    flow.screen === "card" && flow.conceptIndex === 0 && flow.cardIndex === 0
  );
}

/**
 * A lookup the Lesson Revision guarantees. A miss means the flow and the lesson disagree.
 * @template T
 * @param {T | undefined} value
 * @param {string} what
 * @returns {T}
 */
function found(value, what) {
  if (value === undefined) {
    throw new Error(`${what} is not in this Lesson Revision`);
  }
  return value;
}

/**
 * The Card or Question the learner is looking at. The summary shows neither.
 * @param {Lesson} lesson
 * @param {Position} flow
 * @returns {Card | Question | undefined}
 */
export function current(lesson, flow) {
  if (isCardScreen(flow)) {
    return lesson.concepts[flow.conceptIndex].cards[flow.cardIndex];
  }
  return lesson.questions.find((question) => question.id === flow.queue[0]);
}

/**
 * The Question at the head of the queue, on a question or feedback screen.
 * @param {Lesson} lesson
 * @param {Position} flow
 * @returns {Question}
 */
export function currentQuestion(lesson, flow) {
  return found(
    lesson.questions.find((question) => question.id === flow.queue[0]),
    `Question ${flow.queue[0]}`,
  );
}

/**
 * The Concept the current surface belongs to.
 * @param {Lesson} lesson
 * @param {Position} flow
 */
export function activeConcept(lesson, flow) {
  const item = current(lesson, flow);
  let concept;
  if (!isCardScreen(flow) && item && "conceptId" in item) {
    concept = lesson.concepts.find(
      (candidate) => candidate.id === item.conceptId,
    );
  } else {
    concept = lesson.concepts[flow.conceptIndex];
  }
  return found(concept ?? lesson.concepts.at(-1), "The active Concept");
}

/**
 * @param {Lesson} lesson
 * @param {Concept} concept
 * @param {"drawable" | "reserved" | "all"} kind
 * @returns {string[]}
 */
function questionIds(lesson, concept, kind) {
  return poolQuestions(lesson, concept.id, kind).map((question) => question.id);
}

/**
 * Begin the formative Check for the Concept the learner just finished reading.
 * A Check never draws a reserved Question; those are kept back for the Wrap-up.
 * @param {Lesson} lesson
 * @param {Flow} flow
 * @param {Attempt} attempt
 * @returns {Flow}
 */
export function startCheck(lesson, flow, attempt) {
  const concept = lesson.concepts[flow.conceptIndex];
  const queue = shuffled(
    questionIds(lesson, concept, "drawable"),
    attempt.seed,
  );
  return {
    ...flow,
    screen: "question",
    flowKind: "check",
    seed: attempt.seed,
    attemptId: attempt.attemptId,
    queue,
    feedback: null,
  };
}

/**
 * The Question the Wrap-up asks for one Concept: a reserved Question first, so the learner
 * meets one the Checks never showed. Only a Pool without a reserved Question falls back to any.
 * @param {Lesson} lesson
 * @param {Concept} concept
 * @param {number} seed
 */
export function wrapUpQuestionId(lesson, concept, seed) {
  const reserved = questionIds(lesson, concept, "reserved");
  const candidates = reserved.length
    ? reserved
    : questionIds(lesson, concept, "all");
  return shuffled(candidates, seed)[0];
}

/**
 * Begin the Wrap-up: one Question per Concept in authored Concept order.
 * @param {Lesson} lesson
 * @param {Attempt} attempt
 * @param {ReadonlySet<string>} [learned]  Concepts it does not ask about anymore
 * @returns {Flow}
 */
export function startWrapUp(lesson, attempt, learned = new Set()) {
  const queue = lesson.concepts.flatMap((concept, index) =>
    learned.has(concept.id)
      ? []
      : [wrapUpQuestionId(lesson, concept, attempt.seed + index)],
  );
  const position = { conceptIndex: lesson.concepts.length - 1, cardIndex: 0 };
  const attemptFields = {
    seed: attempt.seed,
    attemptId: attempt.attemptId,
    queue,
    wrapTotal: queue.length,
  };
  return {
    screen: "question",
    flowKind: "wrap_up",
    ...position,
    ...attemptFields,
    feedback: null,
    detour: null,
  };
}

/** What the learner has done by the time a lesson read from the start is at `flow`. @param {Lesson} lesson @param {Flow} flow @returns {Standing} */
function walked(lesson, flow) {
  const done = flow.flowKind === "wrap_up" ? lesson.concepts : [];
  const read = lesson.concepts.slice(0, flow.conceptIndex + 1);
  return {
    cardsSeen: new Set(
      [...read, ...done].flatMap(({ cards }) => cards.map(({ id }) => id)),
    ),
    learnedConcepts: new Set(done.map(({ id }) => id)),
    redo: [],
  };
}

/**
 * What comes after a Concept: the first Card not read yet, then the Check of each Concept to redo,
 * then the Wrap-up over the Concepts that are not learned, then the summary.
 * @param {Lesson} lesson
 * @param {Standing} standing
 * @param {Attempt} attempt
 * @returns {Flow}
 */
export function nextStep(lesson, standing, attempt) {
  for (const [conceptIndex, { cards }] of lesson.concepts.entries()) {
    const cardIndex = cards.findIndex(({ id }) => !standing.cardsSeen.has(id));
    if (cardIndex !== -1) return { ...cardsFlow(conceptIndex), cardIndex };
  }
  const again = lesson.concepts.findIndex(({ id }) =>
    standing.redo.includes(id),
  );
  if (again !== -1) return startCheck(lesson, cardsFlow(again), attempt);
  const { learnedConcepts } = standing;
  if (lesson.concepts.every(({ id }) => learnedConcepts.has(id))) {
    return {
      ...cardsFlow(lesson.concepts.length - 1),
      screen: "summary",
      flowKind: "wrap_up",
    };
  }
  return startWrapUp(lesson, attempt, learnedConcepts);
}

/**
 * Continue from a Card: the next Card, or the Concept Check after the last one. While the learner
 * is looking back at Cards they already read (a `detour` is set), the last Card returns to the
 * Question or Card the look-back started from instead of opening a new Check. A Card that a
 * correction added to a learned Concept is read, and its Questions are not asked again.
 * @param {Lesson} lesson
 * @param {Flow} flow
 * @param {Attempt} attempt
 * @param {Standing} [standing]  Omitted, the learner reads the lesson from the start
 * @returns {Flow}
 */
export function continueFromCard(
  lesson,
  flow,
  attempt,
  standing = walked(lesson, flow),
) {
  const concept = lesson.concepts[flow.conceptIndex];
  if (
    !flow.detour &&
    standing.learnedConcepts.has(concept.id) &&
    concept.cards.every(({ id }) => standing.cardsSeen.has(id))
  ) {
    return nextStep(lesson, standing, attempt);
  }
  if (flow.cardIndex < concept.cards.length - 1) {
    return { ...flow, cardIndex: flow.cardIndex + 1 };
  }
  if (flow.detour) return leaveCorrective(flow);
  return startCheck(lesson, flow, attempt);
}

/**
 * The Concept that owns a Question.
 * @param {Lesson} lesson
 * @param {Question} question
 */
function conceptOf(lesson, question) {
  return found(
    lesson.concepts.find((concept) => concept.id === question.conceptId),
    `Concept ${question.conceptId}`,
  );
}

/**
 * Feedback for one submitted answer, following the plugin's pedagogy: every option has its own
 * feedback, a chosen distractor names the belief behind it, and every wrong or unknown answer
 * points at the Card that corrects it.
 * @param {Lesson} lesson
 * @param {Question} question
 * @param {unknown} answer
 * @param {boolean} idk
 * @param {boolean} correct
 * @returns {Feedback}
 */
export function buildFeedback(lesson, question, answer, idk, correct) {
  const concept = conceptOf(lesson, question);
  if (question.type !== "mcq") {
    const text = idk
      ? `The answer is ${plainAsMarkup(
          question.type === "numeric" && question.unit
            ? `${question.answer} ${question.unit}`
            : String(question.answer),
        )}. ${question.feedback}`
      : question.feedback;
    return {
      correct,
      idk,
      text,
      belief: null,
      cardId: correct ? null : question.correctingCardId,
    };
  }
  const keyText =
    concept.options.find((option) => option.id === question.key)?.text ?? "";
  if (idk) {
    return {
      correct: false,
      idk: true,
      text: `The answer is: ${plainAsMarkup(keyText)} ${question.feedback[question.key]}`,
      belief: null,
      cardId: question.correctingCardId,
    };
  }
  const chosen =
    typeof answer === "string" && Object.hasOwn(question.feedback, answer)
      ? answer
      : question.key;
  const text = question.feedback[chosen];
  if (correct) {
    return { correct: true, idk: false, text, belief: null, cardId: null };
  }
  const misconceptionId = Object.hasOwn(question.map, chosen)
    ? question.map[chosen]
    : null;
  const misconception = concept.misconceptions.find(
    (candidate) => candidate.id === misconceptionId,
  );
  return {
    correct: false,
    idk: false,
    text,
    belief: misconception?.statement ?? null,
    cardId: misconception?.correctingCardId ?? question.correctingCardId,
  };
}

/**
 * Evaluate an answer and attach feedback. Feedback never auto-advances.
 * @template {Position} F
 * @param {Lesson} lesson
 * @param {F} flow
 * @param {unknown} answer
 * @param {boolean} idk
 * @returns {{ question: Question, correct: boolean, flow: F }}
 */
export function submitAnswer(lesson, flow, answer, idk) {
  const question = currentQuestion(lesson, flow);
  const correct = !idk && evaluateAnswer(lesson, question, answer);
  const feedback = buildFeedback(lesson, question, answer, idk, correct);
  return { question, correct, flow: { ...flow, feedback } };
}

/**
 * Leave feedback: retry from the Concept, move to the next step, or finish.
 * @param {Lesson} lesson
 * @param {Flow} flow
 * @param {Attempt} attempt
 * @param {Standing} [standing]  Omitted, the learner reads the lesson from the start
 * @returns {Flow}
 */
export function advance(
  lesson,
  flow,
  attempt,
  standing = walked(lesson, flow),
) {
  const feedback = flow.feedback ?? { correct: false, idk: false };
  if (flow.flowKind === "check") {
    const next = advanceCheck({
      queue: flow.queue,
      correct: feedback.correct,
      idk: feedback.idk,
    });
    if (!next.done) return { ...flow, queue: next.queue, feedback: null };
    return nextStep(lesson, standing, attempt);
  }
  const next = advanceWrapUp({
    queue: flow.queue,
    correct: feedback.correct,
    seed: flow.seed,
  });
  if (!next.done) return { ...flow, queue: next.queue, feedback: null };
  // An answer from another device, or a correction, can have brought a Concept back meanwhile.
  const after = nextStep(lesson, standing, attempt);
  return after.screen === "summary"
    ? { ...flow, screen: "summary", queue: [], feedback: null }
    : after;
}

/**
 * Open the correcting Card as a detour that remembers where to return.
 * @param {Lesson} lesson
 * @template {Position & { detour: F | null }} F
 * @param {F} flow
 * @returns {F}
 */
export function enterCorrective(lesson, flow) {
  const question = currentQuestion(lesson, flow);
  const cardId = flow.feedback?.cardId ?? question.correctingCardId;
  const owns = (/** @type {Card} */ card) => card.id === cardId;
  const conceptIndex = lesson.concepts.findIndex((concept) =>
    concept.cards.some(owns),
  );
  const cardIndex = lesson.concepts[conceptIndex].cards.findIndex(owns);
  return {
    ...flow,
    detour: structuredClone(flow),
    conceptIndex,
    cardIndex,
    screen: "corrective",
  };
}

/**
 * Return from the correcting Card to the Question it interrupted.
 * @template {Position & { detour: F | null }} F
 * @param {F} flow
 * @returns {F}
 */
export function leaveCorrective(flow) {
  if (!flow.detour) throw new Error("No detour to return from");
  return { ...flow.detour, detour: null };
}

/**
 * Look back at the last Card of a Concept from a Question or from the first Card of the next
 * Concept. The look-back is a detour like the correcting Card: it remembers the flow it started
 * from, and Continue on that last Card returns there. An open detour is kept, never nested.
 * @param {Lesson} lesson
 * @param {Flow} flow
 * @param {number} conceptIndex  The Concept whose Cards to look back at
 * @returns {Flow}
 */
function lookBack(lesson, flow, conceptIndex) {
  const detour = flow.detour ?? structuredClone(flow);
  const cardIndex = lesson.concepts[conceptIndex].cards.length - 1;
  return { ...flow, detour, screen: "card", conceptIndex, cardIndex };
}

/**
 * The square Back action: move to the prior surface without touching progress.
 * - A correcting Card returns to the Question it interrupted, as in drill.
 * - A Question, answered or not, looks back at the last Card of its Concept.
 * - A Card shows the previous Card, or the last Card of the previous Concept at a Concept's first
 *   Card. Looking back never reverses progress: Continue on the last Card of a look-back returns to
 *   where the look-back started rather than opening a Check.
 * - The very first Card and the Learned summary stay put; the shell leaves for the overview there.
 * @param {Lesson} lesson
 * @param {Flow} flow
 * @returns {Flow}
 */
export function stepBack(lesson, flow) {
  if (flow.screen === "corrective") return leaveCorrective(flow);
  if (flow.screen === "question") {
    const concept = activeConcept(lesson, flow);
    return lookBack(lesson, flow, lesson.concepts.indexOf(concept));
  }
  if (flow.screen === "card" && flow.cardIndex > 0) {
    return { ...flow, cardIndex: flow.cardIndex - 1 };
  }
  if (flow.screen === "card" && flow.conceptIndex > 0) {
    return lookBack(lesson, flow, flow.conceptIndex - 1);
  }
  return flow;
}

/**
 * Whether the square Back action has nowhere to go inside the lesson: the first Card of the first
 * Concept, or the Learned summary. The shell then returns to the overview.
 * @param {Flow} flow
 */
export function leavesShellOnBack(flow) {
  return atFirstCard(flow) || flow.screen === "summary";
}
