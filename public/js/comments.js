// @ts-check
// Comments on a Card: highlighting text shows a small toolbar with a speech bubble and copy, the
// commented text stays highlighted, and choosing it opens the comment. The toolbar and the sheet live
// outside the surface, so a redraw never takes away what the learner is writing.
import {
  cardComment,
  commentsOn,
  partStart,
  quoteAt,
} from "../../src/client/comments/place.js";
import { commentStore } from "../../src/client/comments/store.js";
import { createCommentSync } from "../../src/client/comments/sync.js";
import { CHECK, escape, icon } from "../../src/client/ui/controls.js";
import { MAX_COMMENT } from "../../src/shared/comments/comment.js";
import { renderMarkup } from "../../src/shared/lessons/markup.js";

/** @typedef {import("../../src/shared/lessons/types.js").Lesson} Lesson */
/** @typedef {import("../../src/client/comments/store.js").CommentRecord} CommentRecord */
/** @typedef {NonNullable<ReturnType<typeof quoteAt>>} Quote */
/** @typedef {{ lesson: Lesson, path: string, write: boolean }} Place  `write` is false for a guest */

const BUBBLE =
  "M8 9h8 M8 13h6 M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-5l-5 3v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12z";
const COPY =
  "M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667z M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1";
/** How long a selection has to stand still, so the toolbar does not chase a finger. */
const STILL_MS = 200;
/** Between a selection made with a finger and the toolbar: room for the handle at its start. */
const HANDLE = 20;
/**
 * How far a phone's own menu for the selection reaches. An iPhone puts it under the text, over anything
 * of ours, and above the text when it has less than ROOM below.
 */
const MENU = 76;
const ROOM = 120;

/** @type {HTMLElement|null} */
let surface = null;
/** @type {Place|null} */
let place = null;
/** @type {CommentRecord[]} */
let records = [];
/** What is highlighted right now. @type {{ card: HTMLElement, text: string, quote: Quote }|null} */
let chosen = null;
/** The highlights are out of date, and wait until nothing is selected. */
let stale = false;
let touch = matchMedia("(pointer: coarse)").matches;
let pressed = false;
/** A press on the toolbar can drop the selection before its click arrives. */
let holding = false;
/** @type {ReturnType<typeof setTimeout>|undefined} */
let timer;
/** Text of a comment whose sheet closed without saving, by comment or by quote. @type {Map<string, string>} */
const drafts = new Map();

const bar = document.createElement("div");
bar.className = "quotebar";
bar.hidden = true;
bar.setAttribute("role", "toolbar");
bar.setAttribute("aria-label", "Highlighted text");
const said = document.createElement("p");
said.className = "sr";
said.setAttribute("role", "status");
/** @type {HTMLDialogElement|null} */
let sheet = null;

const sync = createCommentSync({
  store: commentStore,
  onChange: () => reload(),
});

/** @param {Element} card @returns {HTMLElement[]} */
function partsOf(card) {
  return /** @type {HTMLElement[]} */ ([
    ...card.querySelectorAll("[data-part]"),
  ]);
}

/** @param {HTMLElement[]} parts */
function texts(parts) {
  return parts.map((part) => part.textContent ?? "");
}

/** A Card's text as the reader sees it, for one that is not on screen. @param {import("../../src/shared/lessons/types.js").Card} card */
function readParts(card) {
  return [card.heading, ...card.body].map((source) => {
    const template = document.createElement("template");
    template.innerHTML = renderMarkup(source);
    return template.content.textContent ?? "";
  });
}

/** Take the highlights off again. @param {HTMLElement} card */
function unmark(card) {
  for (const mark of card.querySelectorAll(".commented")) {
    const parent = mark.parentNode;
    mark.replaceWith(...mark.childNodes);
    parent?.normalize();
  }
}

/**
 * Highlight a stretch of a Card's text. It can run through several tags and paragraphs, so each piece
 * of text gets its own highlight, and only the first is a stop for the keyboard.
 * @param {HTMLElement} card
 * @param {string} id
 * @param {import("../../src/client/comments/place.js").Span} span
 */
function mark(card, id, { start, end }) {
  let at = 0;
  let first = true;
  for (const part of partsOf(card)) {
    /** @type {Text[]} */
    const nodes = [];
    const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
    while (walker.nextNode())
      nodes.push(/** @type {Text} */ (walker.currentNode));
    for (const node of nodes) {
      const from = Math.max(start - at, 0);
      const to = Math.min(end - at, node.length);
      at += node.length;
      if (from >= to) continue;
      const piece = from ? node.splitText(from) : node;
      if (to - from < piece.length) piece.splitText(to - from);
      const highlight = document.createElement("span");
      highlight.className = "commented";
      highlight.dataset.comment = id;
      if (first) {
        highlight.tabIndex = 0;
        highlight.setAttribute("role", "button");
        highlight.setAttribute("aria-haspopup", "dialog");
      }
      first = false;
      piece.replaceWith(highlight);
      highlight.append(piece);
    }
    // The line break between two parts.
    at += 1;
  }
}

function draw() {
  if (!surface || !place) return;
  // Changing the text under a selection would drop it.
  if (chosen) {
    stale = true;
    return;
  }
  stale = false;
  const shown = place.write
    ? records.filter(({ change }) => change !== "delete")
    : [];
  for (const card of surface.querySelectorAll("[data-card]")) {
    if (!(card instanceof HTMLElement)) continue;
    unmark(card);
    for (const { record, span } of commentsOn(
      place.lesson,
      card.dataset.card ?? "",
      shown,
      readParts,
    )) {
      mark(card, record.id, span);
    }
  }
}

async function reload() {
  records = await commentStore.all();
  draw();
}

/** What is selected inside one Card, or null. @returns {typeof chosen} */
function selected() {
  const selection = getSelection();
  if (!selection?.rangeCount || selection.isCollapsed || !surface) return null;
  const range = selection.getRangeAt(0);
  const inside = [range.startContainer, range.endContainer]
    .map((node) =>
      (node instanceof Element ? node : node.parentElement)?.closest(
        "[data-card]",
      ),
    )
    .find((card) => card && surface?.contains(card));
  if (!(inside instanceof HTMLElement)) return null;
  const parts = partsOf(inside);
  const words = texts(parts);
  let start = -1;
  let end = -1;
  for (const [index, part] of parts.entries()) {
    if (!range.intersectsNode(part)) continue;
    const whole = document.createRange();
    whole.selectNodeContents(part);
    const from =
      range.compareBoundaryPoints(Range.START_TO_START, whole) > 0
        ? lengthTo(part, range.startContainer, range.startOffset)
        : 0;
    const to =
      range.compareBoundaryPoints(Range.END_TO_END, whole) < 0
        ? lengthTo(part, range.endContainer, range.endOffset)
        : words[index].length;
    if (start < 0) start = partStart(words, index) + from;
    end = partStart(words, index) + to;
  }
  if (start < 0) return null;
  const quote = quoteAt(words, { start, end });
  const text = words.join("\n").slice(start, end).trim();
  return quote && { card: inside, text, quote };
}

/** @param {HTMLElement} part @param {Node} node @param {number} offset */
function lengthTo(part, node, offset) {
  const before = document.createRange();
  before.selectNodeContents(part);
  before.setEnd(node, offset);
  return before.toString().length;
}

function hideBar() {
  bar.hidden = true;
  chosen = null;
  if (stale) draw();
}

/**
 * Under the selection with a mouse, and above it for a finger, where the phone's own menu is not. Low on
 * the screen that menu is above too, and the toolbar stands higher. With no room above, it goes below
 * the menu.
 */
function positionBar() {
  const box = getSelection()?.getRangeAt(0).getBoundingClientRect();
  if (!box) return;
  const { width, height } = bar.getBoundingClientRect();
  // The style sheet puts the clock and the camera of the phone in this margin.
  const highest = parseFloat(getComputedStyle(bar).scrollMarginTop) + 8;
  const lowest = innerHeight - height - 8;
  const gap = innerHeight - box.bottom < ROOM ? MENU : HANDLE;
  const above = box.top - gap - height;
  const under = box.bottom + (touch ? MENU : 8);
  const top = touch && above >= highest ? above : Math.min(under, lowest);
  const left = Math.min(
    Math.max(box.left + box.width / 2 - width / 2, 8),
    document.documentElement.clientWidth - width - 8,
  );
  bar.style.top = `${top + scrollY}px`;
  bar.style.left = `${left + scrollX}px`;
}

function showBar() {
  chosen = selected();
  if (!chosen || !place) return hideBar();
  const comment = place.write
    ? `<button type="button" data-bar="comment" aria-label="Comment">${icon(BUBBLE)}</button>`
    : "";
  bar.innerHTML = `${comment}<button type="button" data-bar="copy" aria-label="Copy">${icon(COPY)}</button>`;
  bar.hidden = false;
  positionBar();
}

function selectionMoved() {
  clearTimeout(timer);
  if (holding || sheet) return;
  if (getSelection()?.isCollapsed !== false) return hideBar();
  timer = setTimeout(() => {
    if (!pressed) showBar();
  }, STILL_MS);
}

/** @param {string} text */
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The text is still selected, so the older way copies it.
    return document.execCommand("copy");
  }
}

// The text stays selected while a button is pressed. Only the mouse event is stopped: Safari sends no
// click after a touch whose pointer event was.
bar.addEventListener("mousedown", (event) => {
  event.preventDefault();
  holding = true;
});
bar.addEventListener("click", async (event) => {
  holding = false;
  const target = /** @type {Element} */ (event.target);
  const button = target.closest("button");
  const at = chosen;
  if (!button || !at) return;
  if (button.dataset.bar === "comment") {
    bar.hidden = true;
    return openSheet(at.card, null, at.quote);
  }
  if (!(await copy(at.text))) {
    said.textContent = "Could not copy.";
    return;
  }
  said.textContent = "Copied.";
  button.innerHTML = icon(CHECK);
  setTimeout(() => {
    if (chosen === at) hideBar();
    said.textContent = "";
  }, 1200);
});

/** Comments whose highlight this element is part of, the innermost first. @param {Element} element */
function under(element) {
  /** @type {string[]} */
  const ids = [];
  for (
    let at = element.closest(".commented");
    at instanceof HTMLElement;
    at = at.parentElement?.closest(".commented") ?? null
  ) {
    ids.push(at.dataset.comment ?? "");
  }
  return ids.filter((id) => records.some((record) => record.id === id));
}

/** @param {Element} element */
function openFrom(element) {
  const ids = under(element);
  const card = element.closest("[data-card]");
  if (ids.length && card instanceof HTMLElement) openSheet(card, ids, null);
}

/**
 * The sheet for a new comment, or for the comments under one highlight.
 * @param {HTMLElement} card
 * @param {string[]|null} ids
 * @param {Quote|null} at
 */
function openSheet(card, ids, at) {
  const where = place;
  if (!where || sheet) return;
  const { lesson, path } = where;
  const cardId = card.dataset.card ?? "";
  let index = 0;
  let asking = false;
  /** Saved or deleted, so there is no draft to keep. */
  let settled = false;
  const dialog = document.createElement("dialog");
  sheet = dialog;
  dialog.className = "sheet commentsheet";
  dialog.setAttribute("aria-labelledby", "comment-title");

  const open = () => {
    const record = records.find(({ id }) => id === ids?.[index]);
    const quote = record?.comment.quote ?? at?.quote ?? "";
    const key =
      record?.id ?? `${cardId}:${at?.paragraph}:${at?.start}:${quote}`;
    return { record, quote, key };
  };
  const field = () =>
    /** @type {HTMLTextAreaElement} */ (dialog.querySelector("textarea"));

  /** Keep what was typed, so closing the sheet by accident loses nothing. */
  const keep = () => {
    const { record, key } = open();
    const text = field().value;
    if (text.trim() && text !== record?.comment.body) drafts.set(key, text);
    else drafts.delete(key);
  };

  const count = () => {
    const text = field().value;
    const left = MAX_COMMENT - text.length;
    const note = /** @type {HTMLElement} */ (dialog.querySelector("#left"));
    note.textContent = left <= 100 ? `${left} left` : "";
    const save = dialog.querySelector('[data-sheet="save"]');
    if (save instanceof HTMLButtonElement) save.disabled = !text.trim();
  };

  const paint = () => {
    const { record, quote, key } = open();
    const text = drafts.get(key) ?? record?.comment.body ?? "";
    const title = !record
      ? "New comment"
      : ids && ids.length > 1
        ? `Comment ${index + 1} of ${ids.length}`
        : "Comment";
    const state = record?.problem
      ? `<p class="notice bad" role="alert">${escape(record.problem)}</p>`
      : record?.change
        ? '<p class="how">Saved on this device. It is sent when there is a connection.</p>'
        : "";
    const next =
      ids && ids.length > 1
        ? '<button type="button" class="go quiet" data-sheet="next">Next</button>'
        : "";
    const actions = asking
      ? '<p class="sure">Delete this comment for good?</p><div class="choices"><button type="button" class="go bad" data-sheet="yes">Delete</button><button type="button" class="go quiet" data-sheet="no">Keep it</button></div>'
      : `<div class="choices"><button type="submit" class="go" data-sheet="save">Save</button><button type="button" class="go quiet" data-sheet="cancel">Cancel</button>${next}${
          record
            ? '<button type="button" class="go quiet away" data-sheet="delete">Delete</button>'
            : ""
        }</div>`;
    dialog.innerHTML = `<form><h2 id="comment-title" tabindex="-1">${title}</h2><blockquote>${escape(quote)}</blockquote><textarea maxlength="${MAX_COMMENT}" rows="4" placeholder="Leave comment for your agent" aria-label="Comment for your agent"${
      asking ? " readonly" : ""
    }>${escape(text)}</textarea><p id="left" class="how" aria-live="polite"></p>${state}${actions}</form>`;
    count();
  };

  /** @param {(now: CommentRecord | undefined) => CommentRecord | null | undefined} change @param {string} id @param {string} done */
  const store = async (id, change, done) => {
    if (settled) return;
    settled = true;
    drafts.delete(open().key);
    await commentStore.update(id, change);
    dialog.close();
    getSelection()?.removeAllRanges();
    chosen = null;
    await reload();
    said.textContent = done;
    const highlight = surface?.querySelector(
      `[data-comment="${CSS.escape(id)}"][tabindex]`,
    );
    if (highlight instanceof HTMLElement) {
      highlight.focus({ preventScroll: true });
    }
    sync.push();
  };

  const save = () => {
    const { record } = open();
    const body = field().value.trim();
    if (!body) return;
    if (record) {
      if (body === record.comment.body && !record.problem) {
        drafts.delete(record.id);
        return dialog.close();
      }
      return store(
        record.id,
        (now) => ({
          ...(now ?? record),
          comment: { ...record.comment, body },
          change: "save",
          problem: null,
        }),
        "Comment saved.",
      );
    }
    if (!at) return;
    const id = crypto.randomUUID();
    const comment = cardComment(lesson, cardId, at, body, {
      id,
      writtenAt: Date.now(),
      path,
    });
    return store(
      id,
      () => ({ id, comment, sent: false, change: "save", problem: null }),
      "Comment saved.",
    );
  };

  dialog.addEventListener("input", count);
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !asking) {
      event.preventDefault();
      save();
    }
  });
  dialog.addEventListener("submit", (event) => {
    event.preventDefault();
    save();
  });
  dialog.addEventListener("click", (event) => {
    const target = /** @type {Element} */ (event.target);
    const button = target.closest("[data-sheet]");
    if (!(button instanceof HTMLElement)) return;
    const { record } = open();
    switch (button.dataset.sheet) {
      case "cancel":
        field().value = record?.comment.body ?? "";
        return dialog.close();
      case "next":
        keep();
        index = (index + 1) % (ids?.length ?? 1);
        return paint();
      case "delete":
      case "no":
        keep();
        asking = button.dataset.sheet === "delete";
        paint();
        return /** @type {HTMLElement} */ (
          dialog.querySelector(asking ? '[data-sheet="no"]' : "textarea")
        ).focus();
      case "yes":
        if (!record) return;
        return store(
          record.id,
          (now) => ({
            ...(now ?? record),
            change: "delete",
            problem: null,
          }),
          "Comment deleted.",
        );
    }
  });
  dialog.addEventListener("close", () => {
    if (!settled) keep();
    dialog.remove();
    if (sheet === dialog) sheet = null;
    getSelection()?.removeAllRanges();
    hideBar();
  });
  paint();
  document.body.append(dialog);
  dialog.showModal();
  // An open comment is read first, and a phone would cover it with the keyboard.
  if (ids) /** @type {HTMLElement} */ (dialog.querySelector("h2")).focus();
  else field().focus();
}

document.addEventListener("selectionchange", selectionMoved);
document.addEventListener(
  "pointerdown",
  (event) => {
    touch = event.pointerType !== "mouse";
    pressed = !touch;
    holding = event.target instanceof Node && bar.contains(event.target);
  },
  true,
);
for (const name of ["pointerup", "pointercancel"]) {
  document.addEventListener(
    name,
    () => {
      if (!pressed) return;
      pressed = false;
      selectionMoved();
    },
    true,
  );
}
addEventListener("resize", () => {
  if (chosen && !bar.hidden) positionBar();
});
document.addEventListener("click", (event) => {
  // The end of a drag over a highlight is a selection, not a tap on it.
  if (getSelection()?.isCollapsed === false) return;
  if (event.target instanceof Element) openFrom(event.target);
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  if (
    event.target instanceof Element &&
    event.target.classList.contains("commented")
  ) {
    event.preventDefault();
    openFrom(event.target);
  }
});
document.body.append(bar, said);

export const comments = {
  /** Who is here. A guest sees no comments and leaves none. @param {boolean} signedIn */
  setSignedIn(signedIn) {
    sync.setEnabled(signedIn);
  },
  /** Read this device, so the first Card is drawn with its highlights. */
  load: reload,
  sync: () => sync.sync(),
  /** Highlight the comments on the Cards just drawn in `root`. @param {HTMLElement} root @param {Place} where */
  show(root, where) {
    surface = root;
    place = where;
    chosen = null;
    bar.hidden = true;
    draw();
  },
  /** Another page is on screen: what was open belongs to the last one. */
  close() {
    sheet?.close();
    hideBar();
  },
  /** Drop what the server has too, for a guest or the next person on this device. */
  async forget() {
    await commentStore.forget("sent");
    await reload();
  },
  /**
   * Before signing out: send what is waiting, then clear this device. False when something could not be
   * sent yet, and everything is still here.
   * @returns {Promise<boolean>}
   */
  async leave() {
    await sync.push();
    const waiting = (await commentStore.all()).some(
      ({ change, problem }) => change && !problem,
    );
    if (waiting) return false;
    await commentStore.forget("all");
    drafts.clear();
    await reload();
    return true;
  },
};
