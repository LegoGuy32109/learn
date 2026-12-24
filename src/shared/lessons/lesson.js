// @ts-check
/** @typedef {import("./types.d.ts").Lesson} Lesson */
/** @typedef {import("./types.d.ts").Question} Question */
/** @typedef {import("./types.d.ts").Card} Card */
/** @typedef {import("./types.d.ts").Slides} Slides */
/** @typedef {import("./types.d.ts").Sound} Sound */
/** @typedef {import("./types.d.ts").Quote} Quote */

/**
 * Structural invariants of the bundled demo.
 * @param {Lesson} lesson
 */
export function validateLesson(lesson) {
  const errors = [];
  if (lesson.concepts?.length !== 3) {
    errors.push("demo has exactly three concepts");
  }
  const ids = new Set();
  const questions = lesson.questions || [];
  for (const concept of lesson.concepts || []) {
    if (!concept.id || ids.has(concept.id)) {
      errors.push("concept IDs must be unique");
    }
    ids.add(concept.id);
    if (concept.cards.length < 2 || concept.cards.length > 4) {
      errors.push("each concept has 2–4 cards");
    }
    if (concept.options?.length !== 3) {
      errors.push("each concept shares exactly three options");
    }
    if (
      !concept.cards.every(
        (card) => Array.isArray(card.body) && card.body.length > 0,
      )
    )
      errors.push("each card body is a paragraph array");
    const pool = questions.filter(
      (question) => question.conceptId === concept.id,
    );
    if (pool.filter((question) => !question.reserved).length < 3) {
      errors.push("each concept has at least 3 drawable questions");
    }
    if (!pool.some((question) => question.reserved)) {
      errors.push("each concept reserves a question for the Wrap-up");
    }
  }
  const types = new Set(questions.map((question) => question.type));
  for (const type of /** @type {const} */ (["mcq", "numeric", "short"])) {
    if (!types.has(type)) errors.push(`missing ${type}`);
  }
  return errors;
}

/**
 * Questions in one Concept's Pool. Reserved Questions are never drawn by a Check.
 * @param {Lesson} lesson
 * @param {string} conceptId
 * @param {"drawable" | "reserved" | "all"} kind
 * @returns {Question[]}
 */
export function poolQuestions(lesson, conceptId, kind) {
  return lesson.questions.filter((question) => {
    if (question.conceptId !== conceptId) return false;
    if (kind === "all") return true;
    return kind === "reserved"
      ? question.reserved === true
      : question.reserved !== true;
  });
}

/**
 * @param {Lesson} lesson
 * @param {string} id
 * @returns {Question | undefined}
 */
export const question = (lesson, id) =>
  lesson.questions.find((q) => q.id === id);

/**
 * @param {Lesson} lesson
 * @param {string} id
 * @returns {Card | undefined}
 */
export const card = (lesson, id) =>
  lesson.concepts.flatMap((c) => c.cards).find((c) => c.id === id);

/**
 * What stands at one place, in the order of the list. An entry this copy of the application does not
 * know is left out, so a newer lesson still opens.
 * @typedef {{ slides: Slides } | { sound: Sound }} Shown
 * @typedef {{ quote: Quote }} Quoted  Only on a Card
 * @param {Pick<Lesson, "media">} lesson
 * @param {(at: Record<string, unknown>) => boolean} here
 */
function standingAt(lesson, here) {
  /** @type {(Shown | Quoted)[]} */
  const found = [];
  for (const entry of lesson.media ?? []) {
    if (!entry.at || !here(entry.at)) continue;
    if ("quote" in entry) {
      if (entry.quote?.text) found.push({ quote: entry.quote });
    } else if ("sound" in entry) {
      if (entry.sound?.abc) found.push({ sound: entry.sound });
    } else if (entry.slides?.steps) {
      const { slides } = entry;
      const known =
        "svg" in slides || slides.steps.every((step) => "abc" in step);
      if (known) found.push({ slides });
    }
  }
  return found;
}

/** The Slides and Sounds at one place. @type {(...place: Parameters<typeof standingAt>) => Shown[]} */
const shownAt = (lesson, here) =>
  standingAt(lesson, here).flatMap((part) => ("quote" in part ? [] : [part]));

/**
 * A Card in reading order: its paragraphs, and the Slides, Sounds and quotes between them.
 * @param {Pick<Lesson, "media">} lesson
 * @param {Card} card
 * @returns {({ text: string } | Shown | Quoted)[]}
 */
export function cardFlow(lesson, card) {
  /** @param {number} after */
  const shownAfter = (after) =>
    standingAt(lesson, (at) => at.card === card.id && at.after === after);
  return [
    ...shownAfter(0),
    ...card.body.flatMap((text, index) => [{ text }, ...shownAfter(index + 1)]),
  ];
}

/** What stands under the text of a Question. @param {Pick<Lesson, "media">} lesson @param {string} questionId */
export function questionMedia(lesson, questionId) {
  return shownAt(
    lesson,
    (at) => at.question === questionId && at.feedback === undefined,
  );
}

/**
 * What stands under the feedback of a Question. `answer` is the option the feedback is about, or true
 * when the Question has one feedback.
 * @param {Pick<Lesson, "media">} lesson
 * @param {string} questionId
 * @param {string | true} answer
 */
export function feedbackMedia(lesson, questionId, answer) {
  return shownAt(
    lesson,
    (at) => at.question === questionId && at.feedback === answer,
  );
}

/** The picture or the Sound of an option, or undefined. @param {Pick<Lesson, "media">} lesson @param {string} conceptId @param {string} optionId */
export function optionMedia(lesson, conceptId, optionId) {
  return shownAt(
    lesson,
    (at) => at.concept === conceptId && at.option === optionId,
  ).at(0);
}
