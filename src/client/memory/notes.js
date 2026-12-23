// @ts-check
// The notes agents keep about the learner, as the page Memory shows them. Nothing here is kept on the
// device: a note that was deleted somewhere else must not look as if it still stands.
import { apiFetch } from "../api.js";
import { ask } from "../ask.js";

/** @typedef {import("../../shared/api/v1.d.ts").NoteReply} Note */
/** @typedef {import("../../shared/api/v1.d.ts").EndedNoteReply} EndedNote */
/** @typedef {import("../../shared/api/v1.d.ts").AllNotesReply} AllNotes */
/** @typedef {import("../api.js").Fetch} Fetch */
/** A note with its earlier wordings, the last one first. @typedef {{ note: Note, earlier: EndedNote[] }} StandingNote */
/** The same for a retired note, whose last wording stands no more. @typedef {{ note: EndedNote, earlier: EndedNote[] }} RetiredNote */

const PATH = "/api/v1/memory";
/** @param {string} id */
const pathOf = (id) => `${PATH}/${encodeURIComponent(id)}`;

/** @param {Fetch} [send] @returns {Promise<import("../ask.js").Outcome<AllNotes>>} */
export function listNotes(send = apiFetch) {
  return ask(send, "GET", `${PATH}?all=true`);
}

/** Put the learner's words in the place of the wording they saw. @param {Note} note @param {string} body @param {Fetch} [send] @returns {Promise<import("../ask.js").Outcome<Note>>} */
export function editNote({ id, wordingId }, body, send = apiFetch) {
  return ask(send, "PUT", `${pathOf(id)}?base=${wordingId}`, { body });
}

/** @param {string} id @param {Fetch} [send] @returns {Promise<import("../ask.js").Outcome<void>>} */
export function deleteNote(id, send = apiFetch) {
  return ask(send, "DELETE", pathOf(id));
}

/**
 * Every wording under its note.
 * @param {AllNotes} all
 * @returns {{ standing: StandingNote[], retired: RetiredNote[] }}
 */
export function gathered({ notes, ended }) {
  const earlier = Map.groupBy(ended, ({ id }) => id);
  const standing = notes.map((note) => ({
    note,
    earlier: earlier.get(note.id) ?? [],
  }));
  for (const { id } of notes) earlier.delete(id);
  const retired = [...earlier.values()].map(([note, ...rest]) => ({
    note,
    earlier: rest,
  }));
  return { standing, retired };
}
