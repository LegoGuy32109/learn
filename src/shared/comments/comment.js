// @ts-check
// What a comment may hold. The browser checks a comment before it is saved on the device, and the
// server checks it again, with the same rules.
import { isRecord } from "../json.js";

/** @typedef {import("../api/v1.d.ts").CommentRequest} CommentRequest */

export const MAX_COMMENT = 1000;
export const MAX_QUOTE = 500;
/** The most comments an account can have, so nobody fills the database. */
export const MAX_COMMENTS = 2000;
/** The most replies in one thread, and in one account. */
export const MAX_THREAD = 50;
export const MAX_REPLIES = 4000;
/** How many of those are kept for the learner, so agents that fill the rest cannot stop them from writing. */
export const LEARNERS_IN_THREAD = 10;
export const LEARNERS_REPLIES = 1000;
const MAX_SURFACE = 60;
const MAX_PATH = 300;
const MAX_PLACE = 500;
const MAX_CONTEXT = 2000;

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** @param {unknown} value @returns {value is string} */
export function isCommentId(value) {
  return typeof value === "string" && UUID.test(value);
}

/** A comment's text as it is stored, or null when it is empty or too long. @param {unknown} body */
export function commentBody(body) {
  if (typeof body !== "string") return null;
  const text = body.trim();
  return text && text.length <= MAX_COMMENT ? text : null;
}

/** @param {unknown} value @param {number} max @returns {value is string} */
function short(value, max) {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

/**
 * A comment as it can be stored, or what is wrong with it in one sentence.
 * @param {unknown} value
 * @returns {CommentRequest | string}
 */
export function readComment(value) {
  if (!isRecord(value)) return "Send the comment as a JSON object.";
  const { id, surface, path, place, context, writtenAt } = value;
  const quote = value.quote ?? null;
  const body = commentBody(value.body);
  if (!isCommentId(id)) {
    return "id is a UUID in lower case, made where the comment was written.";
  }
  if (!body) return `body is 1 to ${MAX_COMMENT} characters.`;
  if (!short(surface, MAX_SURFACE)) {
    return `surface is 1 to ${MAX_SURFACE} characters.`;
  }
  if (!short(path, MAX_PATH) || !path.startsWith("/")) {
    return `path starts with "/" and has at most ${MAX_PATH} characters.`;
  }
  if (!short(place, MAX_PLACE)) return `place is 1 to ${MAX_PLACE} characters.`;
  if (quote !== null && !short(quote, MAX_QUOTE)) {
    return `quote is null or 1 to ${MAX_QUOTE} characters.`;
  }
  if (!isRecord(context) || JSON.stringify(context).length > MAX_CONTEXT) {
    return `context is an object of at most ${MAX_CONTEXT} characters.`;
  }
  if (
    typeof writtenAt !== "number" ||
    !Number.isSafeInteger(writtenAt) ||
    writtenAt < 0
  ) {
    return "writtenAt is a time in milliseconds.";
  }
  return { id, body, surface, path, place, quote, context, writtenAt };
}
