// @ts-check
/** @typedef {import("./app.js").Nav} Nav */
/** @typedef {import("../../src/client/library/shelf-model.js").ShelfEntry} ShelfEntry */
// The page of deleted lessons, at /deleted. An agent takes a lesson off the shelf; here the learner
// brings it back, or deletes it for good after a question.
import {
  backButton,
  bind,
  CHECK,
  escape,
  icon,
} from "../../src/client/ui/controls.js";
import { deletedLessons } from "../../src/client/library/shelf-view.js";
import { confirmErase } from "./erase.js";
import { eraseAll, eraseButton, plural } from "./shelf.js";

/** The ticked lessons, or null when the learner is not selecting. @type {Set<string>|null} */
let picked = null;
/** What the last action did, in words. */
let said = "";
/** A request is on its way; a second tap waits for it. */
let busy = false;

/**
 * @param {HTMLElement} root
 * @param {Nav} nav
 */
export function renderDeleted(root, nav) {
  const entries = deletedLessons(nav.shelf);
  const online = nav.account.signedIn && nav.remoteStatus === "ok";
  if (!online || !entries.length) picked = null;
  if (picked) {
    const here = new Set(entries.map(({ lessonId }) => lessonId));
    picked = new Set([...picked].filter((id) => here.has(id)));
  }
  const focused = document.activeElement;
  const action =
    focused instanceof HTMLElement && root.contains(focused)
      ? focused.dataset.action
      : undefined;
  const toggle =
    online && entries.length
      ? `<button class="textbtn" data-action="${picked ? "done" : "select"}">${picked ? "Done" : "Select"}</button>`
      : "";
  root.innerHTML = `<section class="page overview settings deleted${picked ? " selecting" : ""}"><div class="topbar">${backButton(
    "settings",
    "Back to settings",
  )}<h1>Deleted lessons</h1>${toggle}</div><div id="deleted-notes" role="status">${notes(nav, online)}</div>${list(
    entries,
    online,
    nav.remoteStatus === "loading",
  )}${selectionBar(entries)}</section>`;
  bind(
    root,
    (pressed) => handle(pressed, entries, nav),
    () => {},
  );
  if (action === undefined) return;
  const again = [...root.querySelectorAll("[data-action]")].find(
    (candidate) =>
      /** @type {HTMLElement} */ (candidate).dataset.action === action,
  );
  if (again instanceof HTMLElement) again.focus({ preventScroll: true });
}

/** @param {Nav} nav @param {boolean} online */
function notes(nav, online) {
  const notice = nav.notice
    ? `<p class="notice bad" role="alert">${escape(nav.notice)}</p>`
    : "";
  const away =
    online || nav.remoteStatus === "loading"
      ? ""
      : '<p class="notice">Connect to restore lessons or to delete them for good.</p>';
  return `${notice}${away}${said ? `<p class="notice" id="deleted-said">${said}</p>` : ""}`;
}

/** @param {ShelfEntry[]} entries @param {boolean} online @param {boolean} loading */
function list(entries, online, loading) {
  if (!entries.length) {
    return `<div class="empty" id="deleted-none"><p>${
      loading
        ? "Loading"
        : "Nothing here. A lesson that an agent deletes waits here until you restore it or delete it for good."
    }</p></div>`;
  }
  const rows = entries.map((entry) => row(entry, online)).join("");
  return `<div class="rows">${rows}</div>${online && !picked ? eraseAll(entries.length) : ""}`;
}

/** @param {ShelfEntry} entry @param {boolean} online */
function row(entry, online) {
  const id = escape(entry.lessonId);
  const main = `<span class="lmain"><span class="lname">${escape(
    entry.title,
  )}</span><span class="lsub"><span class="lmeta">${escape(deletion(entry))}</span></span></span>`;
  if (picked) {
    const ticked = picked.has(entry.lessonId);
    return `<button class="lesson" data-lesson="${id}" data-action="pick:${id}" role="checkbox" aria-checked="${ticked}"><span class="tick" aria-hidden="true">${
      ticked ? icon(CHECK) : ""
    }</span>${main}</button>`;
  }
  const restore = online
    ? `<button class="go quiet" data-action="restore:${id}" aria-label="Restore ${escape(entry.title)}">Restore</button>`
    : "";
  return `<div class="lesson gone" data-lesson="${id}">${main}${restore}</div>`;
}

/** When a lesson was deleted and by whom, in the agent's own word for itself. @param {ShelfEntry} entry */
function deletion(entry) {
  const day = new Date(entry.deletedAt ?? 0).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  return `Deleted ${day} by ${entry.deletedBy ?? "a personal token"}`;
}

/** @param {ShelfEntry[]} entries */
function selectionBar(entries) {
  if (!picked) return "";
  const everything = picked.size === entries.length;
  const idle = picked.size && !busy ? "" : " disabled";
  return `<div id="deleted-actions"><div class="selectbar"><button class="textbtn" data-action="${
    everything ? "pick-none" : "pick-all"
  }">${everything ? "Clear" : `Select all ${entries.length}`}</button>${eraseButton(
    picked.size,
    idle,
  )}<button class="go" data-action="restore"${idle}${
    picked.size ? ` aria-label="Restore ${plural(picked.size)}"` : ""
  }>Restore${picked.size ? ` ${picked.size}` : ""}</button></div></div>`;
}

/**
 * @param {string} action
 * @param {ShelfEntry[]} entries
 * @param {Nav} nav
 */
async function handle(action, entries, nav) {
  if (busy) return;
  const [verb, ...rest] = action.split(":");
  const value = rest.join(":");
  if (verb === "settings") {
    picked = null;
    said = "";
    return nav.show("settings", "/settings");
  }
  if (verb === "select" || verb === "pick-none") picked = new Set();
  else if (verb === "done") picked = null;
  else if (verb === "pick-all") {
    picked = new Set(entries.map(({ lessonId }) => lessonId));
  } else if (verb === "pick" && picked) {
    if (!picked.delete(value)) picked.add(value);
  } else if (verb === "restore") {
    return restore(value ? [value] : [...(picked ?? [])], nav);
  } else if (verb === "erase" || verb === "erase-all") {
    const chosen = entries.filter(
      ({ lessonId }) => verb === "erase-all" || picked?.has(lessonId),
    );
    return erase(chosen, nav);
  }
  said = "";
  await nav.refresh();
}

/** @param {string[]} lessonIds @param {Nav} nav */
async function restore(lessonIds, nav) {
  if (!lessonIds.length) return;
  busy = true;
  said = "";
  try {
    if (await nav.restore(lessonIds)) {
      said = `${plural(lessonIds.length)} restored.`;
      picked = null;
    }
  } finally {
    busy = false;
  }
  await nav.refresh();
}

/** @param {ShelfEntry[]} chosen @param {Nav} nav */
async function erase(chosen, nav) {
  if (
    !chosen.length ||
    !(await confirmErase(
      chosen.map(({ title }) => title),
      "account",
    ))
  )
    return;
  busy = true;
  said = "";
  try {
    const gone = await nav.eraseForGood(chosen.map(({ lessonId }) => lessonId));
    if (gone.length) {
      said = `${plural(gone.length)} deleted for good.`;
      picked = null;
    }
  } finally {
    busy = false;
  }
  await nav.refresh();
}
