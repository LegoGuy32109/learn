// @ts-check
// What progress is worth after a lesson was corrected. An AI corrects a lesson with a new immutable
// revision, and the learner goes on with it. Nothing is copied or restarted: the events of every
// revision stay as they are, and these pure functions decide what each one means for one revision.
// The browser and the server run the same ones, and the order of the events makes no difference.
import { cardFlow, optionMedia, questionMedia } from "../lessons/lesson.js";
import { evaluateAnswer } from "./evaluate.js";

/** What these rules read of a Lesson Revision. @typedef {Pick<import("../lessons/types.d.ts").Lesson, "revisionId" | "concepts" | "questions" | "media">} Taught */
/** @typedef {import("./types.d.ts").CardSeen} CardSeen */
/** @typedef {import("./types.d.ts").QuestionAnswered} QuestionAnswered */
/** @typedef {{ type: string, lessonRevisionId?: unknown }} LearningEvent */
/** The content of a lesson's revisions, by revision ID. @typedef {ReadonlyMap<string, Taught>} Revisions */

/**
 * @template E
 * @typedef {object} Carried
 * @property {E[]} events       The evidence that counts for the revision, each answer marked against it
 * @property {string[]} redo    The Concepts whose Questions come back, in the lesson's order
 * @property {string[]} corrected  The Cards the learner saw, and not yet in this wording, in the lesson's order
 */

/** @param {LearningEvent} event @returns {event is LearningEvent & CardSeen} */
const isCardSeen = (event) => event.type === "card_seen";

/** @param {LearningEvent} event @returns {event is LearningEvent & QuestionAnswered} */
const isAnswer = (event) => event.type === "question_answered";

/** Text without its spacing, which is the only difference that is certainly not a new meaning. @param {unknown} text */
const spaced = (text) => String(text).replace(/\s+/g, " ").trim();

/**
 * What a Question asks, shows and plays and what its right answer is, or null when the lesson does not have it. More
 * accepted spellings, a wider tolerance and other feedback leave this as it was.
 * @param {Taught} lesson
 * @param {string} questionId
 */
export function questionWording(lesson, questionId) {
  const question = lesson.questions.find(({ id }) => id === questionId);
  if (!question) return null;
  const { type, conceptId } = question;
  const concept = lesson.concepts.find(({ id }) => id === conceptId);
  const answer =
    question.type === "mcq"
      ? [
          question.key,
          (concept?.options ?? [])
            .map(({ id, text }) => [
              `${id}: ${spaced(text)}`,
              optionMedia(lesson, conceptId, id),
            ])
            .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)),
        ]
      : [
          spaced(question.answer),
          question.type === "numeric" ? (question.unit ?? null) : null,
        ];
  return JSON.stringify([
    type,
    conceptId,
    spaced(question.stem),
    answer,
    questionMedia(lesson, questionId),
  ]);
}

/** What a Card says, shows and plays, or null when the lesson does not have it. @param {Taught} lesson @param {string} cardId */
export function cardWording(lesson, cardId) {
  for (const concept of lesson.concepts) {
    const card = concept.cards.find(({ id }) => id === cardId);
    if (card) {
      const flow = cardFlow(lesson, card).map((part) =>
        "text" in part ? spaced(part.text) : part,
      );
      return JSON.stringify([spaced(card.heading), ...flow]);
    }
  }
  return null;
}

/**
 * Whether `lesson` is the lesson these events were made in, corrected. It is another lesson when a
 * Concept the learner started is gone. An event of a revision that is not in `revisions` could be
 * about anything, so then the answer is no as well.
 * @param {Taught} lesson
 * @param {Revisions} revisions
 * @param {readonly LearningEvent[]} events
 */
export function applies(lesson, revisions, events) {
  const concepts = new Set(lesson.concepts.map(({ id }) => id));
  return events.every(
    (event) =>
      revisions.has(String(event.lessonRevisionId)) &&
      (!(isCardSeen(event) || isAnswer(event)) ||
        concepts.has(event.conceptId)),
  );
}

/**
 * The revision to learn on: the first of these, given newest first, that every event can be carried
 * to. Null when there is none, and the learner stays where they are.
 * @template {Taught} T
 * @param {readonly T[]} lessons
 * @param {readonly LearningEvent[]} events
 * @returns {T | null}
 */
export function settledOn(lessons, events) {
  const revisions = new Map(lessons.map((one) => [one.revisionId, one]));
  return lessons.find((one) => applies(one, revisions, events)) ?? null;
}

/**
 * What the events of every revision mean for `lesson`. An answer counts unless a Question of its
 * Concept is rewritten, which is when the learner answered it in one wording and `lesson` has another,
 * and that Question had another wording in the revision the answer was given on. Events of a revision
 * that is not in `revisions` are left out: what they were about is not known.
 * @template {LearningEvent} E
 * @param {Taught} lesson
 * @param {Revisions} revisions
 * @param {readonly E[]} everyEvent
 * @returns {Carried<E>}
 */
export function carry(lesson, revisions, everyEvent) {
  const events = everyEvent.filter((event) =>
    revisions.has(String(event.lessonRevisionId)),
  );
  if (events.every((event) => event.lessonRevisionId === lesson.revisionId)) {
    return { events, redo: [], corrected: [] };
  }
  /** Whether a revision asks this Question as `lesson` does. @type {Map<string, boolean>} */
  const known = new Map();
  /** @param {unknown} revisionId @param {string} questionId */
  const same = (revisionId, questionId) => {
    const key = `${revisionId} ${questionId}`;
    let answer = known.get(key);
    if (answer === undefined) {
      const given = revisions.get(String(revisionId));
      answer =
        given !== undefined &&
        questionWording(given, questionId) ===
          questionWording(lesson, questionId);
      known.set(key, answer);
    }
    return answer;
  };

  /** @type {Map<string, Set<string>>} */
  const rewritten = new Map();
  for (const event of events) {
    if (!isAnswer(event) || same(event.lessonRevisionId, event.questionId)) {
      continue;
    }
    const questions = rewritten.get(event.conceptId) ?? new Set();
    rewritten.set(event.conceptId, questions.add(event.questionId));
  }

  /** @type {E[]} */
  const counted = [];
  /** Concepts with answers that stopped counting, and those with answers that count. */
  const stopped = new Set();
  const answered = new Set();
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {Set<string>} */
  const current = new Set();
  for (const event of events) {
    if (isAnswer(event)) {
      const questions = [...(rewritten.get(event.conceptId) ?? [])];
      const question = lesson.questions.find(
        ({ id }) => id === event.questionId,
      );
      if (
        !question ||
        !questions.every((id) => same(event.lessonRevisionId, id))
      ) {
        stopped.add(event.conceptId);
        continue;
      }
      answered.add(event.conceptId);
      const correct =
        event.answer !== null && evaluateAnswer(lesson, question, event.answer);
      counted.push(event.correct === correct ? event : { ...event, correct });
      continue;
    }
    if (isCardSeen(event)) {
      const wording = cardWording(lesson, event.cardId);
      if (wording === null) continue;
      seen.add(event.cardId);
      const given = revisions.get(String(event.lessonRevisionId));
      if (given && cardWording(given, event.cardId) === wording) {
        current.add(event.cardId);
      }
    }
    counted.push(event);
  }
  return {
    events: counted,
    redo: lesson.concepts
      .map(({ id }) => id)
      .filter((id) => stopped.has(id) && !answered.has(id)),
    corrected: lesson.concepts
      .flatMap(({ cards }) => cards.map(({ id }) => id))
      .filter((id) => seen.has(id) && !current.has(id)),
  };
}
