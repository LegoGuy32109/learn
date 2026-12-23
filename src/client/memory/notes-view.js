// @ts-check
// How the notes read on the page Memory. What agents wrote is text wherever it shows.
import { MAX_NOTE } from "../../shared/memory/note.js";
import { escape } from "../ui/controls.js";
import { gathered } from "./notes.js";

/** @typedef {import("./notes.js").Note} Note */
/** @typedef {import("./notes.js").EndedNote} EndedNote */
/** @typedef {import("./notes.js").AllNotes} AllNotes */

/**
 * @typedef {{
 *   all: AllNotes | null,
 *   open: { id: string, as: "edit" | "delete", body: string } | null,
 *   busy: boolean,
 *   problem: string | null,
 *   said: string | null,
 * }} NotesState
 */

/** @type {ReadonlyArray<[Note["kind"], string]>} */
const GROUPS = [
  ["goal", "Your goals"],
  ["preference", "How you like to learn"],
  ["known", "What you know"],
  ["misconception", "What you mix up"],
  ["request", "What you asked for"],
];

/** @param {number} time */
function day(time) {
  return new Date(time).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/** What the note is about, who wrote it and when. @param {Note} note */
function facts({ topic, from, agent, label, createdAt }) {
  const who =
    from === "learner"
      ? "Your own words"
      : `${agent ?? "An agent"}${label ? `, through ${label}` : ""}`;
  return escape(
    [...(topic ? [`#${topic}`] : []), who, day(createdAt)].join(" · "),
  );
}

/** @param {Note} note */
function wording(note) {
  const guess =
    note.basis === "inferred" ? '<span class="guess">Guess</span> ' : "";
  return `<p class="said">${escape(note.body)}</p><p class="how">${guess}${facts(note)}</p>`;
}

/** The wordings that stood before, folded away. @param {EndedNote[]} earlier */
function before(earlier) {
  if (!earlier.length) return "";
  const rows = earlier.map((note) => `<li>${wording(note)}</li>`).join("");
  return `<details><summary>${
    earlier.length === 1
      ? "1 earlier wording"
      : `${earlier.length} earlier wordings`
  }</summary><ul>${rows}</ul></details>`;
}

/** @param {string} action @param {string} text @param {string} about @param {boolean} busy */
function act(action, text, about, busy) {
  return `<button type="button" class="textbtn" data-action="${escape(action)}" aria-label="${text}: ${escape(about)}"${
    busy ? " disabled" : ""
  }>${text}</button>`;
}

/**
 * @param {Note | EndedNote} note
 * @param {EndedNote[]} earlier
 * @param {NotesState} state
 */
function row(note, earlier, { open, busy }) {
  const off = busy ? " disabled" : "";
  const opened = open?.id === note.id ? open : null;
  const retired = "endedAt" in note;
  let inside = wording(note);
  if (opened?.as === "edit") {
    inside = `<form data-submit="save"><textarea id="note-body" rows="3" maxlength="${MAX_NOTE}" aria-label="The note in your words"${off}>${escape(
      opened.body,
    )}</textarea><p class="how">Your agents can read what you write here, and can't change it.</p><div class="choices"><button class="go"${off}>Save</button><button type="button" class="go quiet" data-action="cancel"${off}>Cancel</button></div></form>`;
  } else if (opened) {
    inside += `<div class="ask" role="alertdialog" aria-labelledby="note-ask"><p id="note-ask">Delete this note${
      earlier.length ? " and its earlier wordings" : ""
    }? This can't be undone.</p><div class="choices"><button type="button" class="go bad" data-action="erase"${off}>Delete</button><button type="button" class="go quiet" data-action="cancel"${off}>Keep it</button></div></div>`;
  } else {
    const ended = retired
      ? `<p class="how">Retired by ${escape(note.endedBy ?? "you")} on ${day(note.endedAt)}. Your agents don't see it.</p>`
      : "";
    const edit = retired ? "" : act(`edit:${note.id}`, "Edit", note.body, busy);
    inside += `${ended}<div class="acts">${edit}${act(`delete:${note.id}`, "Delete", note.body, busy)}</div>${before(earlier)}`;
  }
  return `<li data-note="${escape(note.id)}">${inside}</li>`;
}

/** @param {NotesState} state */
export function notesView(state) {
  const problem = state.problem
    ? `<p class="notice bad" role="alert">${escape(state.problem)}</p>`
    : "";
  if (!state.all) {
    return problem
      ? `${problem}<div class="choices"><button type="button" class="go quiet" data-action="again">Try again</button></div>`
      : '<p class="how">Loading your notes…</p>';
  }
  const { standing, retired } = gathered(state.all);
  const groups = GROUPS.map(([kind, title]) => {
    const rows = standing.filter(({ note }) => note.kind === kind);
    return rows.length
      ? `<section class="notegroup" aria-labelledby="notes-${kind}"><h2 id="notes-${kind}">${title}</h2><ul class="notes">${rows
          .map(({ note, earlier }) => row(note, earlier, state))
          .join("")}</ul></section>`
      : "";
  }).join("");
  const none = groups
    ? ""
    : '<div class="empty" id="notes-none"><p>No notes yet. When your agent learns something that helps the next lesson, it notes it here.</p></div>';
  const kept = retired.some(({ note }) => note.id === state.open?.id);
  const old = retired.length
    ? `<details class="retired"${kept ? " open" : ""}><summary>${
        retired.length === 1
          ? "1 retired note"
          : `${retired.length} retired notes`
      }</summary><ul class="notes">${retired
        .map(({ note, earlier }) => row(note, earlier, state))
        .join("")}</ul></details>`
    : "";
  return `${problem}${groups}${none}${old}`;
}
