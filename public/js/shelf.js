// @ts-check
/** @typedef {import("./app.js").Nav} Nav */
// Mine shelf surface: the account's lessons merged with what this device has cached. The learner
// searches, filters and sorts them here, and archives the ones they are done with. The frame is
// built once and each region is replaced only when its content changed, so typing in the search
// never loses focus and a background refresh never moves the list under a finger.
import {
  CHECK,
  escape,
  icon,
  SEARCH,
  bind,
  stateName,
  CLOSE,
} from "../../src/client/ui/controls.js";
import {
  arrange,
  FILTERS,
  marked,
  SORTS,
  terms,
} from "../../src/client/library/shelf-view.js";
import { field } from "../../src/shared/json.js";
import { comments } from "./comments.js";
import { confirmErase } from "./erase.js";
import { mountFirstAgent } from "./first-agent.js";
import { openTags, tagText } from "./tags.js";
import { accountMessage, accountPanel, handleAccount } from "./account.js";

/** @typedef {import("../../src/client/library/shelf-model.js").ShelfEntry} ShelfEntry */
/** @typedef {import("../../src/client/library/shelf-view.js").ShelfView} ShelfView */
/** @typedef {import("../../src/client/library/shelf-view.js").ShelfRow} ShelfRow */
/** @typedef {import("../../src/client/library/shelf-view.js").ShelfGroup} ShelfGroup */
/** @typedef {import("../../src/client/library/shelf-view.js").Arranged} Arranged */

const REFRESH =
  "M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4 M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4";
const GEAR =
  "M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0";
const TRASH =
  "M4 7l16 0 M10 11l0 6 M14 11l0 6 M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12 M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3";
const BOOK =
  "M19 4v16h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12z M19 16h-12a2 2 0 0 0 -2 2 M9 8h6";

/** Up to this many lessons fit on a phone screen, so the search and the filters stay out of the way. */
const PLAIN_LIMIT = 5;

/** Where this tab keeps the search, the filter and the order across a reload. */
const VIEW_KEY = "learn-shelf-view";

/** @type {ShelfView} */
const view = readView();
/** Lessons ticked for archiving, or null when the learner is not selecting. @type {Set<string>|null} */
let picked = null;
/** The last archive or restore, which Undo reverses. @type {{ lessonIds: string[], archived: boolean }|null} */
let undoable = null;
/** How many lessons the last action erased. */
let erased = 0;
/** Whether they went from the whole account, or only from this device. */
let everywhere = false;
/** An archive request is on its way; a second tap waits for it. */
let busy = false;
let scrolled = 0;

/** Where the shelf was scrolled to when the learner left it. */
export function shelfScroll() {
  return scrolled;
}

/** @returns {ShelfView} */
function readView() {
  /** @type {ShelfView} */
  const start = { query: "", filter: "all", sort: "newest", tag: null };
  try {
    /** @type {unknown} */
    const kept = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? "null");
    const query = field(kept, "query");
    if (typeof query === "string") start.query = query;
    start.filter =
      FILTERS.find(({ id }) => id === field(kept, "filter"))?.id ??
      start.filter;
    start.sort =
      SORTS.find(({ id }) => id === field(kept, "sort"))?.id ?? start.sort;
    const tag = field(kept, "tag");
    if (typeof tag === "string") start.tag = tag;
  } catch {
    // Blocked or unreadable storage: the shelf opens on every lesson, newest first.
  }
  return start;
}

function keepView() {
  try {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify(view));
  } catch {
    // Private windows and blocked site data: the view lasts until the page closes.
  }
}

/**
 * @param {HTMLElement} root
 * @param {Nav} nav
 * @param {boolean} [still]  The learner did not ask for this redraw, so it must not move the list
 */
export function renderShelf(root, nav, still = false) {
  if (!root.querySelector(":scope > .shelf")) frame(root, nav);
  if (still) inPlace(() => update(nav));
  else update(nav);
}

/**
 * Redraw with the rows on screen where they are, although lessons may have arrived above them. With
 * the first row still on screen a new lesson pushes the others down, so that it is seen.
 * @param {() => void} redraw
 */
function inPlace(redraw) {
  const rows = () => [
    .../** @type {NodeListOf<HTMLElement>} */ (
      document.querySelectorAll("#shelf-list [data-lesson]")
    ),
  ];
  const before = rows();
  const first = before.findIndex(
    (row) => row.getBoundingClientRect().bottom > 0,
  );
  const id = first > 0 ? before[first].dataset.lesson : undefined;
  const top = first > 0 ? before[first].getBoundingClientRect().top : 0;
  redraw();
  if (id === undefined) return;
  const row = rows().find(({ dataset }) => dataset.lesson === id);
  if (row)
    scrollBy({
      top: row.getBoundingClientRect().top - top,
      behavior: "instant",
    });
}

/**
 * The parts that never change while the shelf is on screen, with an empty element for each part that
 * does. The page announces changes of surface itself; here only the regions with a status role speak.
 * @param {HTMLElement} root
 * @param {Nav} nav
 */
function frame(root, nav) {
  const sorts = SORTS.map(
    ({ id, label }) => `<option value="${id}">${label}</option>`,
  ).join("");
  root.innerHTML = `<section class="page shelf" aria-live="off">
<header class="libhead" id="shelf-head"></header>
<div id="shelf-notes" role="status"></div>
<div class="shelfside">
<div class="shelftools" id="shelf-tools">
<form class="search" role="search" data-submit="search">${icon(
    SEARCH,
  )}<input id="shelf-search" type="search" enterkeyhint="search" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Search lessons" aria-label="Search lessons, tags and concepts" aria-keyshortcuts="/"><button class="clear" type="button" data-action="clear" aria-label="Clear search">${icon(
    CLOSE,
  )}</button></form>
<div class="filters" id="shelf-filters" role="group" aria-label="Show"></div>
</div>
<div class="filters tags" id="shelf-tags" role="group" aria-label="Tags"></div>
</div>
<div class="shelfbar" id="shelf-bar"><p id="shelf-count" role="status"></p><label class="sort"><span>Sort</span><select id="shelf-sort">${sorts}</select></label><span id="shelf-select"></span></div>
<div id="shelf-list"></div>
<div id="shelf-actions"></div>
</section>`;
  const section = /** @type {HTMLElement} */ (root.firstElementChild);
  section.addEventListener("click", (event) => {
    const button = /** @type {Element} */ (event.target).closest(
      "[data-action]",
    );
    if (button instanceof HTMLElement) {
      handle(button.dataset.action ?? "", nav);
    }
  });
  section.addEventListener("submit", (event) => {
    event.preventDefault();
    region("shelf-search")?.blur();
  });
  const search = /** @type {HTMLInputElement} */ (region("shelf-search"));
  search.value = view.query;
  search.addEventListener("input", () => {
    view.query = search.value;
    update(nav);
  });
  const sort = /** @type {HTMLSelectElement} */ (region("shelf-sort"));
  sort.value = view.sort;
  sort.addEventListener("change", () => {
    view.sort = SORTS.find(({ id }) => id === sort.value)?.id ?? "newest";
    update(nav);
  });
}

/** @param {string} id */
function region(id) {
  return document.getElementById(id);
}

/** What each region last showed, so an unchanged one is left alone. @type {WeakMap<HTMLElement, string>} */
const painted = new WeakMap();

/**
 * Replace one region's content if it changed, and give the keyboard back its place.
 * @param {string} id
 * @param {string} html
 */
function paint(id, html) {
  const element = region(id);
  if (!element || painted.get(element) === html) return;
  painted.set(element, html);
  const focused = document.activeElement;
  const action =
    focused instanceof HTMLElement && element.contains(focused)
      ? focused.dataset.action
      : undefined;
  element.innerHTML = html;
  if (action === undefined) return;
  const again = [...element.querySelectorAll("[data-action]")].find(
    (candidate) =>
      /** @type {HTMLElement} */ (candidate).dataset.action === action,
  );
  if (again instanceof HTMLElement) again.focus({ preventScroll: true });
}

/** Draw every region from the shelf, the view and the selection. @param {Nav} nav */
function update(nav) {
  const entries = nav.shelf.filter(({ deletedAt }) => deletedAt === null);
  const loading = nav.remoteStatus === "loading" && !nav.shelfKnown;
  const tools =
    !loading &&
    (entries.length > PLAIN_LIMIT || entries.some((entry) => entry.archived));
  if (!tools) Object.assign(view, { query: "", filter: "all" });
  if (!tools || !entries.some(({ tags }) => tags.includes(view.tag ?? ""))) {
    view.tag = null;
  }
  if (!canArchive(nav)) picked = null;
  const arranged = arrange(entries, view);
  if (picked) {
    // Only what the learner can see stays ticked, so nothing is archived out of sight.
    picked = new Set([...picked].filter((id) => arranged.shown.includes(id)));
  }
  const section = region("shelf-list")?.parentElement;
  section?.classList.toggle("plain", !tools);
  section?.classList.toggle("selecting", picked !== null);
  region("shelf-tools")?.toggleAttribute("hidden", !tools);
  region("shelf-tags")?.toggleAttribute("hidden", !tools);
  region("shelf-bar")?.toggleAttribute("hidden", !tools);
  region("shelf-list")?.setAttribute("aria-busy", String(loading));
  paint("shelf-head", head(nav));
  paint("shelf-notes", notes(nav));
  paint("shelf-filters", filters(entries, arranged));
  paint("shelf-tags", tagFilters(arranged));
  paint("shelf-count", countText(arranged.shown.length));
  paint("shelf-select", selectToggle(nav, arranged));
  let list = arranged.groups.map(groupView).join("");
  if (loading) list = skeleton();
  else if (!entries.length) list = emptyShelf(nav);
  else if (!arranged.shown.length) list = nothingFound(arranged);
  else if (!picked && view.filter === "archived" && canArchive(nav)) {
    list += eraseAll(arranged.shown.length);
  }
  paint("shelf-list", list);
  const first = region("first-agent");
  if (first && !first.dataset.mounted) {
    first.dataset.mounted = "yes";
    mountFirstAgent(first);
  }
  paint("shelf-actions", selectionBar(arranged));
  keepView();
}

/** Archiving is the account's, so it needs the server's answer. @param {Nav} nav */
function canArchive(nav) {
  return nav.account.signedIn && nav.remoteStatus === "ok";
}

/** @param {Nav} nav */
function head(nav) {
  const refresh =
    nav.account.signedIn || nav.away
      ? `<button class="iconbtn" data-action="refresh" aria-label="Refresh shelf">${icon(
          REFRESH,
        )}</button>`
      : "";
  const who = nav.account.signedIn
    ? `<p id="account-status">Signed in as ${escape(
        nav.account.displayName ?? "",
      )}</p>`
    : "";
  return `<div><h1 class="libtitle">My lessons</h1>${who}</div>${refresh}<button class="iconbtn" data-action="settings" aria-label="Settings">${icon(
    GEAR,
  )}</button>`;
}

/**
 * What the learner should know before the list: a guest's next step, a server that did not answer,
 * an action that failed, and the undo for the last one.
 * @param {Nav} nav
 */
function notes(nav) {
  const guest =
    nav.account.signedIn || nav.away ? "" : accountPanel(nav.account);
  const status = {
    ok: "",
    guest: "",
    loading: "",
    offline:
      "You're offline. Lessons you have opened on this device still work.",
    failed:
      "The server did not answer. Lessons you have opened on this device still work.",
  }[nav.remoteStatus];
  const connection = status
    ? `<p class="notice" id="shelf-status">${status}</p>`
    : "";
  const notice = nav.notice
    ? `<p class="notice bad" role="alert">${escape(nav.notice)}</p>`
    : "";
  const undo = undoable
    ? `<p class="notice undo" id="shelf-undo"><span>${plural(
        undoable.lessonIds.length,
      )} ${undoable.archived ? "archived" : "restored"}.</span><button class="textbtn" data-action="undo">Undo</button></p>`
    : "";
  const gone = erased
    ? `<p class="notice" id="shelf-erased">${plural(erased)} deleted ${
        everywhere ? "for good" : "from this device"
      }.</p>`
    : "";
  return `${guest}${connection}${notice}${undo}${gone}`;
}

/** @param {number} count */
export function plural(count) {
  return count === 1 ? "1 lesson" : `${count} lessons`;
}

/** @param {number} count */
function countText(count) {
  return view.query.trim()
    ? count === 1
      ? "1 match"
      : `${count} matches`
    : plural(count);
}

/**
 * One button per filter that holds a lesson. The counts follow the search; which filters appear does
 * not, so they stay put while the learner types.
 * @param {ShelfEntry[]} entries
 * @param {Arranged} arranged
 */
function filters(entries, arranged) {
  return FILTERS.filter(
    ({ id, holds }) =>
      id === "all" || id === view.filter || entries.some((e) => holds(e)),
  )
    .map(
      ({ id, label }) =>
        `<button class="filter" data-action="filter:${id}" aria-pressed="${
          view.filter === id
        }">${label} <span class="cnt">${arranged.counts[id]}</span></button>`,
    )
    .join("");
}

/** One button per tag. Pressing the pressed one shows every tag again. @param {Arranged} arranged */
function tagFilters({ tags }) {
  if (!tags.length) return "";
  const buttons = tags.map(
    ({ tag, lessons }) =>
      `<button class="filter" data-action="tag:${escape(tag)}" aria-pressed="${
        view.tag === tag
      }"><span>${tagText(tag)}</span> <span class="cnt">${lessons}</span></button>`,
  );
  return `<h2 class="period">Tags</h2>${buttons.join("")}`;
}

/** @param {Nav} nav @param {Arranged} arranged */
function selectToggle(nav, arranged) {
  if (!canArchive(nav) || (!arranged.shown.length && !picked)) return "";
  return picked
    ? '<button class="textbtn" data-action="select-done">Done</button>'
    : '<button class="textbtn" data-action="select">Select</button>';
}

/** @param {ShelfGroup} group */
function groupView(group) {
  const heading = group.label
    ? `<h2 class="period">${escape(group.label)}</h2>`
    : "";
  const rows = group.rows
    .map((row) => rowView(row, group.id === "continue"))
    .join("");
  return `<section class="group${
    group.id === "continue" ? " continue" : ""
  }">${heading}<div class="rows">${rows}</div></section>`;
}

/**
 * One lesson. It opens on a tap, or takes a tick while selecting. The state is always written out;
 * the dial only repeats it.
 * @param {ShelfRow} row
 * @param {boolean} current  In the Continue group, which shows each Concept's progress
 */
function rowView({ entry, concept }, current) {
  const words = terms(view.query);
  const status = `<span class="lstatus"><span class="status ${
    entry.state
  }">${stateName(entry)}</span>${
    entry.outdated ? '<span class="status outdated">Outdated</span>' : ""
  }</span>`;
  const concepts = entry.conceptCount;
  let facts = concepts === 1 ? "1 concept" : `${concepts} concepts`;
  if (entry.state !== "learned" && entry.conceptsLearned > 0) {
    facts = `${entry.conceptsLearned} of ${facts} learned`;
  } else if (entry.state === "seen") facts = "Wrap-up left";
  const found = concept
    ? `<span class="lfound">Covers ${highlight(concept, words)}</span>`
    : "";
  // The pressed tag is on every row, so the rows do not repeat it.
  const tags = entry.tags
    .filter((tag) => tag !== view.tag)
    .map((tag) => `<span class="ltag">${highlight(`#${tag}`, words)}</span>`)
    .join("");
  const main = `<span class="lmain"><span class="lname">${highlight(
    entry.title,
    words,
  )}</span>${found}<span class="lsub">${status}<span class="lmeta">${facts}</span>${comments.fresh(
    entry.lessonId,
  )}${tags}</span>${current ? rail(entry) : ""}</span>`;
  const attributes = `class="lesson" data-lesson="${escape(entry.lessonId)}"`;
  if (picked) {
    const ticked = picked.has(entry.lessonId);
    return `<button ${attributes} data-action="pick:${escape(
      entry.lessonId,
    )}" role="checkbox" aria-checked="${ticked}"><span class="tick" aria-hidden="true">${
      ticked ? icon(CHECK) : ""
    }</span>${main}</button>`;
  }
  return `<button ${attributes} data-action="open:${escape(
    entry.lessonId,
  )}">${dial(entry)}${main}</button>`;
}

/** The share of Concepts read or learned, from this device or, before it is opened here, the server. @param {ShelfEntry} entry */
function conceptsDone(entry) {
  if (entry.state === "seen") return entry.conceptCount;
  const read = entry.progress.conceptStates.filter(
    (concept) => concept.seen || concept.learned,
  ).length;
  return Math.max(read, entry.conceptsLearned);
}

/** @param {ShelfEntry} entry */
function dial(entry) {
  if (entry.state === "learned") {
    return `<span class="dial learned" aria-hidden="true">${icon(CHECK)}</span>`;
  }
  if (entry.state === "not_started") {
    return '<span class="dial" aria-hidden="true"></span>';
  }
  // Started but nothing finished still shows a sliver, so it never looks untouched.
  const part = Math.max(0.1, conceptsDone(entry) / (entry.conceptCount || 1));
  return `<span class="dial part" style="--part:${part.toFixed(
    2,
  )}" aria-hidden="true"></span>`;
}

/** @param {ShelfEntry} entry */
function rail(entry) {
  const done = conceptsDone(entry);
  const segments = Array.from(
    { length: entry.conceptCount },
    (_, index) => `<i><b style="width:${index < done ? 100 : 0}%"></b></i>`,
  );
  return `<span class="rail" aria-hidden="true">${segments.join("")}</span>`;
}

/** @param {string} text @param {string[]} words */
function highlight(text, words) {
  return marked(text, words)
    .map((part) =>
      part.hit ? `<mark>${escape(part.text)}</mark>` : escape(part.text),
    )
    .join("");
}

/** What the learner can do with the ticked lessons. @param {Arranged} arranged */
function selectionBar(arranged) {
  if (!picked) return "";
  const everything = picked.size === arranged.shown.length;
  const archived = view.filter === "archived";
  const verb = archived ? "Restore" : "Archive";
  const idle = picked.size && !busy ? "" : " disabled";
  const tags = `<button class="go quiet" data-action="tags"${
    picked.size ? "" : " disabled"
  }>Tags</button>`;
  return `<div class="selectbar"><button class="textbtn" data-action="${
    everything ? "pick-none" : "pick-all"
  }">${
    everything ? "Clear" : `Select all ${arranged.shown.length}`
  }</button>${tags}${archived ? eraseButton(picked.size, idle) : ""}<button class="go" data-action="archive"${idle}${picked.size ? ` aria-label="${verb} ${plural(picked.size)}"` : ""}>${verb}${picked.size ? ` ${picked.size}` : ""}</button></div>`;
}

/** Deletes the ticked lessons for good, after a question. @param {number} count @param {string} idle */
export function eraseButton(count, idle) {
  return `<button class="iconbtn bad" data-action="erase"${idle} aria-label="Delete ${plural(count)} for good">${icon(
    TRASH,
  )}</button>`;
}

/** Under the list, away from what a thumb rests on. @param {number} count */
export function eraseAll(count) {
  return `<div class="listend"><button class="go quiet away" data-action="erase-all">${
    count === 1 ? "Delete it" : `Delete all ${count}`
  } for good</button></div>`;
}

/** Placeholder rows while the first list loads. */
function skeleton() {
  return `<p class="sr" role="status">Loading your lessons</p><div class="rows skeleton" aria-hidden="true">${'<span class="lesson"><span class="dial"></span><span class="lmain"><i></i><i></i></span></span>'.repeat(
    6,
  )}</div>`;
}

/**
 * No lessons at all. A short explanation, never an error.
 * @param {Nav} nav
 */
function emptyShelf(nav) {
  let text =
    "Lessons you open while signed in stay on this device. Sign in with your passkey while connected to load your shelf.";
  if (nav.account.signedIn && nav.remoteStatus === "ok") {
    return `<div class="empty" id="shelf-empty"><span class="mark">${icon(
      BOOK,
    )}</span><h2>Your shelf is empty</h2><div id="first-agent" aria-live="polite"></div></div>`;
  } else if (nav.account.signedIn) {
    text =
      "You are offline and no lesson is on this device yet. Reconnect and refresh.";
  }
  return `<div class="empty" id="shelf-empty"><span class="mark">${icon(
    BOOK,
  )}</span><h2>Nothing on this shelf yet</h2><p>${text}</p></div>`;
}

/**
 * The search or the filter leaves nothing, with the nearest place that has something.
 * @param {Arranged} arranged
 */
function nothingFound(arranged) {
  const query = view.query.trim();
  const { counts } = arranged;
  const title = query
    ? `No lesson matches “${escape(query)}”`
    : "Nothing here now";
  const elsewhere =
    view.filter !== "all" && counts.all
      ? `<button class="go quiet" data-action="filter:all">Show ${counts.all} in All</button>`
      : view.filter !== "archived" && counts.archived
        ? `<button class="go quiet" data-action="filter:archived">Show ${counts.archived} in Archived</button>`
        : "";
  const clear = query
    ? '<button class="go quiet" data-action="clear">Clear search</button>'
    : "";
  const untag = view.tag
    ? `<button class="go quiet" data-action="tag:${escape(view.tag)}">Show every tag</button>`
    : "";
  const hint = query
    ? "<p>The search looks at lesson titles, tags and concept names.</p>"
    : "";
  return `<div class="empty" id="shelf-none"><h2>${title}</h2>${hint}<div class="actions">${elsewhere}${untag}${clear}</div></div>`;
}

/**
 * @param {string} action
 * @param {Nav} nav
 */
async function handle(action, nav) {
  const [verb, ...rest] = action.split(":");
  const value = rest.join(":");
  if (verb === "open") {
    undoable = null;
    erased = 0;
    return nav.open(value);
  }
  if (verb === "refresh") {
    undoable = null;
    erased = 0;
    const button = document.querySelector('[data-action="refresh"]');
    button?.classList.add("turning");
    // Without a connection this page was served to nobody in particular; only a new load signs it in.
    if (nav.away) return location.reload();
    await nav.reloadShelf();
    return document
      .querySelector('[data-action="refresh"]')
      ?.classList.remove("turning");
  }
  if (verb === "settings") return nav.show("settings", "/settings");
  if (verb === "deleted") return nav.show("deleted", "/deleted");
  if (verb === "filter") {
    view.filter = FILTERS.find(({ id }) => id === value)?.id ?? "all";
    if (picked) picked = new Set();
    return update(nav);
  }
  if (verb === "tag") {
    view.tag = view.tag === value ? null : value;
    if (picked) picked = new Set();
    return update(nav);
  }
  if (verb === "tags" && picked?.size) return openTags([...picked], nav);
  if (verb === "clear") {
    view.query = "";
    const search = /** @type {HTMLInputElement} */ (region("shelf-search"));
    search.value = "";
    update(nav);
    return search.focus();
  }
  if (verb === "select" || verb === "pick-none") picked = new Set();
  else if (verb === "select-done") picked = null;
  else if (verb === "pick-all") {
    picked = new Set(arrange(nav.shelf, view).shown);
  } else if (verb === "pick" && picked) {
    if (!picked.delete(value)) picked.add(value);
  } else if (verb === "archive" && picked?.size) {
    return move([...picked], view.filter !== "archived", nav);
  } else if (verb === "erase" && picked?.size) {
    return eraseForGood([...picked], nav);
  } else if (verb === "erase-all" && view.filter === "archived") {
    return eraseForGood(arrange(nav.shelf, view).shown, nav);
  } else if (verb === "undo" && undoable) {
    return move(undoable.lessonIds, !undoable.archived, nav, false);
  } else if (await handleAccount(action, nav)) return;
  update(nav);
}

/**
 * Archive or restore, then offer the way back. The server cannot archive a lesson it does not have,
 * so for one that only this device holds the choice is to delete it for good, after a question.
 * @param {string[]} lessonIds
 * @param {boolean} archived
 * @param {Nav} nav
 * @param {boolean} [offerUndo]
 */
export async function move(lessonIds, archived, nav, offerUndo = true) {
  if (busy) return;
  busy = true;
  undoable = null;
  erased = 0;
  /** @type {string[]} */
  let left = [];
  try {
    const outcome = await nav.archive(lessonIds, archived);
    if (outcome) {
      left = outcome.onlyHere;
      // What waits for the question stays ticked, so after a no trying again is one tap.
      if (picked) picked = left.length ? new Set(left) : null;
      undoable =
        offerUndo && outcome.moved.length
          ? { lessonIds: outcome.moved, archived }
          : null;
    }
  } finally {
    busy = false;
  }
  await nav.refresh();
  if (left.length) await erase(left, nav);
}

/**
 * Ask, then delete archived lessons for good, wherever they are.
 * @param {string[]} lessonIds
 * @param {Nav} nav
 */
async function eraseForGood(lessonIds, nav) {
  if (busy || !lessonIds.length) return;
  const titles = nav.shelf
    .filter(({ lessonId }) => lessonIds.includes(lessonId))
    .map(({ title }) => title);
  if (!(await confirmErase(titles, "account"))) return;
  busy = true;
  undoable = null;
  try {
    erased = (await nav.eraseForGood(lessonIds)).length;
    everywhere = true;
    if (erased) picked = null;
  } finally {
    busy = false;
  }
  await nav.refresh();
}

/**
 * Ask, then erase lessons that only this device has.
 * @param {string[]} lessonIds
 * @param {Nav} nav
 */
async function erase(lessonIds, nav) {
  const titles = nav.shelf
    .filter(({ lessonId }) => lessonIds.includes(lessonId))
    .map(({ title }) => title);
  if (!(await confirmErase(titles))) {
    const opener =
      document.querySelector('.selectbar [data-action="archive"]') ??
      [...document.querySelectorAll("[data-lesson]")].find(
        (row) =>
          /** @type {HTMLElement} */ (row).dataset.lesson === lessonIds[0],
      );
    if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    return;
  }
  erased = await nav.erase(lessonIds);
  everywhere = false;
  if (erased) picked = null;
  await nav.refresh();
}

/**
 * Keys for the shelf: "/" goes to the search, Escape clears it or ends the selection.
 * @param {KeyboardEvent} event
 * @param {Nav} nav
 */
export function shelfKey(event, nav) {
  const search = /** @type {HTMLInputElement|null} */ (region("shelf-search"));
  if (!search || event.ctrlKey || event.metaKey || event.altKey) return;
  // An open sheet has the keys: its Escape closes it and leaves the search alone.
  if (document.querySelector("dialog[open]")) return;
  const typing =
    event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLSelectElement;
  if (event.key === "/" && !typing && !region("shelf-tools")?.hidden) {
    event.preventDefault();
    search.focus();
    search.select();
  } else if (event.key === "Escape" && view.query) {
    event.preventDefault();
    handle("clear", nav);
  } else if (event.key === "Escape" && picked) handle("select-done", nav);
}

/** Remember the scroll position while the shelf is on screen. */
export function keepShelfScroll() {
  scrolled = scrollY;
}

/**
 * A learning URL that cannot open: the lesson is not on this device and the viewer cannot load it.
 * A guest is asked to sign in; an owner is told why.
 * @param {HTMLElement} root
 * @param {Nav} nav
 */
export function renderLessonPrompt(root, nav) {
  const guest = !nav.account.signedIn;
  const title = guest
    ? "Sign in to open this lesson"
    : "This lesson could not be opened";
  const reason = `${escape(nav.promptReason ?? "")} ${
    guest
      ? "Sign in with your passkey while connected and it will load onto this device."
      : ""
  }`.trim();
  const intro = `<div class="intro"><h1>${title}</h1><p>${reason}</p></div>`;
  const signIn = guest
    ? '<button class="go" data-action="sign-in">Sign in with a passkey</button>'
    : "";
  const actions = `<div class="actions stack">${signIn}<button class="go quiet" data-action="shelf">Back to shelf</button></div>`;
  root.innerHTML = `<section class="page overview prompt">${intro}${accountMessage(
    nav.account,
  )}${actions}</section>`;
  bind(
    root,
    async (action) => {
      if (action === "shelf") return nav.show("shelf", "/");
      await handleAccount(action, nav);
    },
    () => {},
  );
}
