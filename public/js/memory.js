// @ts-check
/** @typedef {import("./app.js").Nav} Nav */
/** @typedef {import("../../src/client/memory/notes-view.js").NotesState} NotesState */
// The page Memory, at /memory: what the learner's agents noted about them. The learner edits any note,
// which makes it theirs, and deletes any.
import {
  deleteNote,
  editNote,
  listNotes,
} from "../../src/client/memory/notes.js";
import { notesView } from "../../src/client/memory/notes-view.js";
import { backButton, bind } from "../../src/client/ui/controls.js";

/** @returns {NotesState} */
const fresh = () => ({
  all: null,
  open: null,
  busy: false,
  problem: null,
  said: null,
});
let state = fresh();

/**
 * Each visit asks the server again.
 * @param {HTMLElement} root
 * @param {Nav} nav
 */
export function renderMemory(root, nav) {
  root.innerHTML = `<section class="page overview settings memory"><div class="topbar">${backButton(
    "settings",
    "Back to settings",
  )}<h1>Memory</h1></div><p class="how">What your agents noted about you, for the next lesson. All of them read it. You can edit or delete anything here.</p><div id="notes"></div><p class="sr" id="notes-said" role="status"></p></section>`;
  root
    .querySelector('[data-action="settings"]')
    ?.addEventListener("click", () => nav.show("settings", "/settings"));
  const box = /** @type {HTMLElement} */ (root.querySelector("#notes"));
  if (!nav.account.signedIn) {
    box.innerHTML = '<p class="notice">Sign in to see your notes.</p>';
    return;
  }
  // A page that is only drawn again keeps what the learner is typing.
  if (!state.open) {
    state = fresh();
    load(root);
  }
  draw(root);
}

/** @param {HTMLElement} root */
async function load(root) {
  const mine = state;
  const outcome = await listNotes();
  if (state !== mine) return;
  if (outcome.ok) state.all = outcome.value;
  else state.problem = outcome.message;
  draw(root);
}

/** @param {HTMLElement} root @param {string} [focus]  What has the focus after it */
function draw(root, focus) {
  const box = root.querySelector("#notes");
  // The learner has left the page while a request was on its way.
  if (!(box instanceof HTMLElement)) return;
  const folded = new Set(
    [...box.querySelectorAll("[data-note] details[open]")].map((details) =>
      details.closest("[data-note]")?.getAttribute("data-note"),
    ),
  );
  const showsRetired = box.querySelector(".retired[open]") !== null;
  box.innerHTML = notesView(state);
  for (const details of box.querySelectorAll("details")) {
    const id = details.closest("[data-note]")?.getAttribute("data-note");
    if (id ? folded.has(id) : showsRetired) details.open = true;
  }
  const said = root.querySelector("#notes-said");
  if (said) said.textContent = state.said ?? "";
  bind(
    box,
    (action) => handle(action, root),
    () => {},
  );
  const field = box.querySelector("#note-body");
  field?.addEventListener("input", () => {
    if (state.open && field instanceof HTMLTextAreaElement) {
      state.open.body = field.value;
    }
  });
  if (!focus) return;
  const target = box.querySelector(focus) ?? root.querySelector(".back");
  if (target instanceof HTMLElement) target.focus();
}

/** @param {string} action @param {HTMLElement} root */
async function handle(action, root) {
  const [verb, id] = action.split(":");
  state.problem = state.said = null;
  if (verb === "again") {
    draw(root);
    return load(root);
  }
  if (verb === "cancel") {
    const was = state.open;
    state.open = null;
    return draw(root, was ? `[data-action="${was.as}:${was.id}"]` : undefined);
  }
  if (verb === "edit" || verb === "delete") {
    const note = state.all?.notes.find((one) => one.id === id);
    state.open = { id, as: verb, body: note?.body ?? "" };
    return draw(
      root,
      verb === "edit" ? "#note-body" : '.ask [data-action="cancel"]',
    );
  }
  const { open, all, busy } = state;
  if (!open || !all || busy) return;
  const note = all.notes.find((one) => one.id === open.id);
  if (verb === "save" && note) {
    const body = open.body.trim();
    if (!body || body === note.body) return handle("cancel", root);
    return change(root, "Note saved.", () => editNote(note, body));
  }
  if (verb === "erase") {
    return change(root, "Note deleted.", () => deleteNote(open.id));
  }
}

/**
 * Make one change and read the notes again. What the learner typed stays when it did not work.
 * @param {HTMLElement} root
 * @param {string} said
 * @param {() => Promise<import("../../src/client/ask.js").Outcome<unknown>>} work
 */
async function change(root, said, work) {
  const mine = state;
  state.busy = true;
  draw(root);
  const done = await work();
  const read = await listNotes();
  if (state !== mine) return;
  state.busy = false;
  if (read.ok) state.all = read.value;
  if (done.ok) {
    const was = state.open;
    state.open = null;
    state.said = said;
    return draw(root, `[data-action="edit:${was?.id}"]`);
  }
  state.problem =
    done.status === 409
      ? "An agent changed this note while you were here. This is how it reads now. Save again to put your words in its place."
      : done.message;
  draw(root);
}
