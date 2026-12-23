// @ts-check
// An answer in words, for the learner's feedback and for an agent that asks what they mix up.

/** @typedef {Pick<import("../lessons/types.d.ts").Lesson, "concepts">} Lesson */
/** @typedef {import("../lessons/types.d.ts").Question} Question */

/** @param {Lesson} lesson @param {Question} question */
function conceptOf(lesson, question) {
  return lesson.concepts.find(({ id }) => id === question.conceptId);
}

/** A choice's text rather than its ID. Anything else as the learner typed it. @param {Lesson} lesson @param {Question} question @param {string | number} answer */
export function answerInWords(lesson, question, answer) {
  if (question.type !== "mcq") return String(answer);
  const option = conceptOf(lesson, question)?.options.find(
    ({ id }) => id === answer,
  );
  return option?.text ?? String(answer);
}

/** The right answer, with its unit. @param {Lesson} lesson @param {Question} question */
export function rightInWords(lesson, question) {
  if (question.type === "mcq") {
    return answerInWords(lesson, question, question.key);
  }
  return question.type === "numeric" && question.unit
    ? `${question.answer} ${question.unit}`
    : String(question.answer);
}

/**
 * The misconception behind a wrong choice, or null when none was named.
 * @param {Lesson} lesson
 * @param {Question} question
 * @param {unknown} answer
 */
export function beliefBehind(lesson, question, answer) {
  if (question.type !== "mcq" || typeof answer !== "string") return null;
  if (answer === question.key || !Object.hasOwn(question.map, answer)) {
    return null;
  }
  const belief = question.map[answer];
  return (
    conceptOf(lesson, question)?.misconceptions.find(
      ({ id }) => id === belief,
    ) ?? null
  );
}
