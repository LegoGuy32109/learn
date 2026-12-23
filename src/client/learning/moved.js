// @ts-check
// Where the learner is, carried from one revision of a lesson to another. A position names Cards and
// Concepts by their place in one revision, so each is looked up by its ID. Pure, like the flow.
import { evaluateAnswer } from "../../shared/learning/evaluate.js";
import { questionWording } from "../../shared/learning/corrections.js";
import { buildFeedback, cardsFlow, nextStep, startCheck } from "./flow.js";

/** @typedef {import("../../shared/lessons/types.js").Lesson} Lesson */
/** @typedef {import("./flow.js").Flow} Flow */
/** @typedef {import("./flow.js").Attempt} Attempt */
/** @typedef {import("./flow.js").Standing} Standing */

/**
 * The learner's answer that the feedback on screen is about, or undefined when no event says.
 * @param {Flow} flow
 * @param {ReadonlyArray<{ type: string } & Record<string, unknown>>} events
 */
function answerOf(flow, events) {
  return events.findLast(
    (event) =>
      event.type === "question_answered" &&
      event.attemptId === flow.attemptId &&
      event.questionId === flow.queue[0],
  );
}

/**
 * The same position in `to`. The learner lands on the same Card or Question. When a Card is gone, the
 * first unread Card of its Concept shows. When a Question is gone or rewritten, its Concept's Check
 * starts again. A look back at a Card ends: the learner is where it started.
 * @param {Lesson} from
 * @param {Lesson} to
 * @param {Flow} flow  A position in `from`
 * @param {Standing} standing  What the learner did, as it counts for `to`
 * @param {ReadonlyArray<{ type: string } & Record<string, unknown>>} events  To word feedback again
 * @param {Attempt} attempt  For a Check or Wrap-up that starts again
 * @returns {Flow}
 */
export function movedFlow(from, to, flow, standing, events, attempt) {
  if (flow.detour) {
    return movedFlow(from, to, flow.detour, standing, events, attempt);
  }
  const id = from.concepts[flow.conceptIndex]?.id;
  const conceptIndex = to.concepts.findIndex((concept) => concept.id === id);
  const next = () => nextStep(to, standing, attempt);
  if (flow.screen === "summary" || conceptIndex === -1) return next();
  const concept = to.concepts[conceptIndex];

  if (flow.screen !== "question") {
    const cardId =
      from.concepts[flow.conceptIndex].cards[flow.cardIndex]?.id ?? "";
    const cardIndex = concept.cards.findIndex((card) => card.id === cardId);
    if (cardIndex !== -1) return { ...cardsFlow(conceptIndex), cardIndex };
    const unread = concept.cards.findIndex(
      (card) => !standing.cardsSeen.has(card.id),
    );
    if (unread !== -1) return { ...cardsFlow(conceptIndex), cardIndex: unread };
    return standing.learnedConcepts.has(concept.id)
      ? next()
      : startCheck(to, cardsFlow(conceptIndex), attempt);
  }

  const wrapUp = flow.flowKind === "wrap_up";
  const again = () =>
    wrapUp ? next() : startCheck(to, cardsFlow(conceptIndex), attempt);
  const [head] = flow.queue;
  const same = questionWording(from, head) === questionWording(to, head);
  const back = wrapUp
    ? standing.redo.length > 0
    : standing.redo.includes(concept.id);
  if (!same || back) return again();
  const queue = flow.queue.filter((questionId) => {
    const question = to.questions.find((one) => one.id === questionId);
    return question && (wrapUp || question.conceptId === concept.id);
  });
  const moved = {
    ...flow,
    queue,
    conceptIndex: wrapUp ? to.concepts.length - 1 : conceptIndex,
  };
  if (!flow.feedback) return moved;
  const question = to.questions.find((one) => one.id === head);
  const given = answerOf(flow, events);
  if (!question || !given) return { ...moved, feedback: null };
  const idk = given.answer === null;
  const correct = !idk && evaluateAnswer(to, question, given.answer);
  return {
    ...moved,
    feedback: buildFeedback(to, question, given.answer, idk, correct),
  };
}

/**
 * The position to go on from in the revision it was saved under. What another device did, or an answer
 * to an earlier wording that arrived late, can have brought a Concept back since: then a finished
 * lesson, or a Wrap-up between two Questions, goes to that Concept first.
 * @param {Lesson} lesson
 * @param {Flow} flow
 * @param {Standing} standing
 * @param {Attempt} attempt
 * @returns {Flow}
 */
export function resumedFlow(lesson, flow, standing, attempt) {
  const finished = flow.screen === "summary";
  const between = flow.flowKind === "wrap_up" && !flow.feedback && !flow.detour;
  if (!finished && !(between && standing.redo.length)) return flow;
  const next = nextStep(lesson, standing, attempt);
  return finished && next.screen === "summary" ? flow : next;
}
