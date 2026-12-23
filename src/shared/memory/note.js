// @ts-check
// What a note about the learner may hold, for the server and the page alike.
import { isCommentId } from "../comments/comment.js";
import { isRecord } from "../json.js";
import { normalizeTag } from "../lessons/tags.js";

/** @typedef {import("../api/v1.d.ts").NoteRequest} NoteRequest */

export const MAX_NOTE = 600;
export const MAX_EVIDENCE = 10;
/** The most notes that stand at once in one account. */
export const MAX_NOTES = 200;
/** The most wordings in one account, earlier and retired ones included. */
export const MAX_WORDINGS = 1000;
/** How many of those are kept for the learner, so agents that fill the rest cannot stop them from editing. */
export const LEARNERS_WORDINGS = 100;

/** In the order in which they are read and shown. @type {NoteRequest["kind"][]} */
export const KINDS = [
  "goal",
  "preference",
  "known",
  "misconception",
  "request",
];
/** @type {NoteRequest["basis"][]} */
export const BASES = ["said", "shown", "inferred"];

/** An address, with its scheme or without: another agent could be led there. */
const ADDRESS =
  /[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b[\w-]+(\.[\w-]+)*\.[a-z]{2,}\//i;

/**
 * A note as it can be stored, or what is wrong with it in one sentence.
 * @param {unknown} value
 * @returns {NoteRequest | string}
 */
export function readNote(value) {
  if (!isRecord(value)) return "Send the note as a JSON object.";
  const kind = KINDS.find((one) => one === value.kind);
  const basis = BASES.find((one) => one === value.basis);
  const evidence = value.evidence ?? [];
  if (!kind) return `kind is one of ${KINDS.join(", ")}.`;
  const body = typeof value.body === "string" ? value.body.trim() : "";
  if (!body || body.length > MAX_NOTE) {
    return `body is one fact in 1 to ${MAX_NOTE} characters.`;
  }
  if (ADDRESS.test(body)) {
    return "A note holds no web address. Say it in words.";
  }
  if (!basis) return `basis is one of ${BASES.join(", ")}.`;
  const given = value.topic ?? null;
  const topic = typeof given === "string" ? normalizeTag(given) : null;
  if (given !== null && topic === null) {
    return "topic is one lesson tag, or null for a note about everything.";
  }
  if (
    !Array.isArray(evidence) ||
    evidence.length > MAX_EVIDENCE ||
    !evidence.every(isCommentId)
  ) {
    return `evidence is a list of at most ${MAX_EVIDENCE} IDs of answers, comments, Questions or lessons.`;
  }
  return { kind, topic, body, basis, evidence: [...new Set(evidence)] };
}
