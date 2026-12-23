// @ts-check
// Where a comment belongs in a Card. A Card's text is its parts, the heading and then each paragraph,
// one per line; a comment keeps its quote, the part it starts in and the position there. The quote
// decides: after an update it is looked for again, as near as possible to where it was.
import { MAX_QUOTE } from "../../shared/comments/comment.js";
import { field } from "../../shared/json.js";

/** @typedef {import("../../shared/api/v1.d.ts").CommentReply} CommentReply */
/** What the browser wrote, and from the server on its thread too. @typedef {import("../../shared/api/v1.d.ts").CommentRequest & Partial<CommentReply>} Comment */
/** @typedef {import("../../shared/lessons/types.js").Lesson} Lesson */
/** @typedef {import("../../shared/lessons/types.js").Card} Card */
/** @typedef {{ start: number, end: number }} Span  Positions in the Card's text */

/** The `surface` of a comment on a Card. */
export const CARD = "lesson.card";

/** @param {string[]} parts */
export function cardText(parts) {
  return parts.join("\n");
}

/** Where a part starts in the Card's text. @param {string[]} parts @param {number} index */
export function partStart(parts, index) {
  return parts.slice(0, index).reduce((sum, part) => sum + part.length + 1, 0);
}

/**
 * What the learner highlighted, without the space around it and at most as long as a quote may be.
 * @param {string[]} parts
 * @param {Span} span
 * @returns {{ quote: string, paragraph: number, start: number } | null}
 */
export function quoteAt(parts, { start, end }) {
  const chosen = cardText(parts).slice(start, end);
  const text = chosen.trim();
  if (!text) return null;
  const from = start + chosen.indexOf(text);
  let paragraph = 0;
  while (
    paragraph + 1 < parts.length &&
    partStart(parts, paragraph + 1) <= from
  ) {
    paragraph += 1;
  }
  // Half of a surrogate pair is not a character.
  const quote = text
    .slice(0, MAX_QUOTE)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  return { quote, paragraph, start: from - partStart(parts, paragraph) };
}

/**
 * Where a comment's quote is in this Card now, or null when the text is gone.
 * @param {string[]} parts
 * @param {Pick<Comment, "quote" | "context">} comment
 * @returns {Span | null}
 */
export function findQuote(parts, { quote, context }) {
  if (!quote) return null;
  const text = cardText(parts);
  const was =
    partStart(parts, Number(context.paragraph) || 0) +
    (Number(context.start) || 0);
  let best = -1;
  for (
    let at = text.indexOf(quote);
    at >= 0;
    at = text.indexOf(quote, at + 1)
  ) {
    if (best < 0 || Math.abs(at - was) < Math.abs(best - was)) best = at;
  }
  return best < 0 ? null : { start: best, end: best + quote.length };
}

/** @param {Lesson} lesson */
function cardsOf(lesson) {
  return lesson.concepts.flatMap((concept) => concept.cards);
}

/**
 * Where each comment on a lesson's Cards stands now. A Card that an update replaced has a new ID, so
 * its comments move to the first Card that still holds the quote. `span` is null when the Card is
 * still there and the words are not, and `cardId` too when the Card is gone.
 * @template {{ comment: Comment }} T
 * @param {Lesson} lesson
 * @param {T[]} records
 * @param {(card: Card) => string[]} partsOf  A Card's parts as the reader sees them
 * @returns {{ record: T, cardId: string | null, span: Span | null }[]}
 */
export function placed(lesson, records, partsOf) {
  const cards = cardsOf(lesson);
  return records.flatMap((record) => {
    const { comment } = record;
    if (
      comment.surface !== CARD ||
      comment.context.lessonId !== lesson.lessonId
    ) {
      return [];
    }
    const home =
      cards.find(({ id }) => id === comment.context.cardId) ??
      cards.find((candidate) => findQuote(partsOf(candidate), comment));
    return {
      record,
      cardId: home?.id ?? null,
      span: home ? findQuote(partsOf(home), comment) : null,
    };
  });
}

/**
 * A new comment on a Card.
 * @param {Lesson} lesson
 * @param {string} cardId
 * @param {NonNullable<ReturnType<typeof quoteAt>>} at
 * @param {string} body
 * @param {{ id: string, writtenAt: number, path: string }} made
 * @returns {Comment}
 */
export function cardComment(lesson, cardId, at, body, made) {
  const concept = lesson.concepts.find(({ cards }) =>
    cards.some(({ id }) => id === cardId),
  );
  const number =
    (concept?.cards.findIndex(({ id }) => id === cardId) ?? -1) + 1;
  return {
    id: made.id,
    body,
    surface: CARD,
    path: made.path,
    place:
      `${lesson.title}, ${concept?.title}, Card ${number} of ${concept?.cards.length}`.slice(
        0,
        500,
      ),
    quote: at.quote,
    context: {
      lessonId: lesson.lessonId,
      revisionId: lesson.revisionId,
      conceptId: concept?.id,
      cardId,
      paragraph: at.paragraph,
      start: at.start,
    },
    writtenAt: made.writtenAt,
  };
}

/** Whether a stored value has what this module reads. @param {unknown} value @returns {value is Comment} */
export function isComment(value) {
  return (
    typeof field(value, "id") === "string" &&
    typeof field(value, "body") === "string" &&
    typeof field(value, "context") === "object" &&
    field(value, "context") !== null
  );
}
