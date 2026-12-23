// @ts-check
// Comments on a Card: highlighting text shows a small toolbar with a speech bubble and copy, the
// commented text stays highlighted, and choosing it opens the thread: public/js/thread.js. The toolbar
// and the sheet live outside the surface, so a redraw never takes away what the learner is writing.
import {
  cardComment,
  partStart,
  placed,
  quoteAt,
} from "../../src/client/comments/place.js";
import { commentStore } from "../../src/client/comments/store.js";
import { createCommentSync } from "../../src/client/comments/sync.js";
import { threadOf, unread } from "../../src/client/comments/thread.js";
import { CHECK, escape, icon } from "../../src/client/ui/controls.js";
import { MAX_COMMENT } from "../../src/shared/comments/comment.js";
import { cardFlow } from "../../src/shared/lessons/lesson.js";
import { renderMarkup } from "../../src/shared/lessons/markup.js";
import { counted, threadSheet } from "./thread.js";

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
/** Text whose sheet closed without saving, by where it was typed. @type {Map<string, string>} */
const drafts = new Map();

const bar = document.createElement("div");
bar.className = "quotebar";
bar.hidden = true;
bar.setAttribute("role", "toolbar");
bar.setAttribute("aria-label", "Highlighted text");
const said = document.createElement("p");
said.className = "sr";
said.setAttribute("role", "status");
/** The sheet that is open. @type {{ refresh(): void, close(): void }|null} */
let sheet = null;
/** Comments whose words are not in the lesson anymore. @type {Set<string>} */
let earlier = new Set();
/** Told when the number of new replies changed. @type {() => void} */
let watcher = () => {};
/** A guest has no threads, whatever an earlier learner left to send. */
let mine = false;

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

/** @typedef {import("../../src/shared/lessons/types.js").Card} Card */
/** @type {WeakMap<Card, string[]>} */
const read = new WeakMap();

/** An authored text as the reader sees it. @param {string} source */
function shown(source) {
  const template = document.createElement("template");
  template.innerHTML = renderMarkup(source);
  return template.content.textContent ?? "";
}

/**
 * A Card's text as the reader sees it, for one that is not on screen: `data-part` in `cardParts`.
 * @param {Lesson} lesson
 * @returns {(card: Card) => string[]}
 */
function readParts(lesson) {
  return (card) => {
    const known = read.get(card);
    if (known) return known;
    const parts = [
      shown(card.heading),
      ...cardFlow(lesson, card).flatMap((part) => {
        if ("text" in part) return [shown(part.text)];
        if ("sound" in part) return part.sound.say ? [part.sound.say] : [];
        return part.slides.steps.map((step) => ("say" in step ? step.say : ""));
      }),
    ];
    read.set(card, parts);
    return parts;
  };
}

/** Take the highlights and what stands under the Card off again. @param {HTMLElement} card */
function unmark(card) {
  card.querySelector(".earlier")?.remove();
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
 * @param {CommentRecord} record
 * @param {import("../../src/client/comments/place.js").Span} span
 */
function mark(card, record, { start, end }) {
  const thread = threadOf(record);
  const fresh = unread(thread).length > 0;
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
      highlight.className = `commented${fresh ? " fresh" : ""}${
        thread.settledAt === null ? "" : " settled"
      }`;
      highlight.dataset.comment = record.id;
      if (first) {
        highlight.tabIndex = 0;
        highlight.setAttribute("role", "button");
        highlight.setAttribute("aria-haspopup", "dialog");
        if (fresh) highlight.setAttribute("aria-description", "New reply");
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
  const { lesson } = place;
  const all = place.write ? placed(lesson, standing(), readParts(lesson)) : [];
  earlier = new Set(
    all.filter(({ span }) => !span).map(({ record }) => record.id),
  );
  for (const card of surface.querySelectorAll("[data-card]")) {
    if (!(card instanceof HTMLElement)) continue;
    unmark(card);
    const here = all.filter(({ cardId }) => cardId === card.dataset.card);
    for (const { record, span } of here) {
      if (span) mark(card, record, span);
    }
    const old = here.filter(({ span }) => !span).map(({ record }) => record);
    if (old.length && card.classList.contains("cardbody")) {
      card.append(earlierButton(old));
    }
  }
}

/** The comments that are not being deleted, oldest first. */
function standing() {
  if (!mine) return [];
  return records
    .filter(({ change }) => change !== "delete")
    .sort(
      (a, b) =>
        a.comment.writtenAt - b.comment.writtenAt || (a.id < b.id ? -1 : 1),
    );
}

/** The way to the threads about words that a correction took out of the Card. @param {CommentRecord[]} old */
function earlierButton(old) {
  const fresh = old.reduce(
    (sum, record) => sum + unread(threadOf(record)).length,
    0,
  );
  const button = document.createElement("button");
  button.type = "button";
  button.className = "textbtn earlier";
  button.dataset.earlier = old.map(({ id }) => id).join(" ");
  button.innerHTML = `${icon(BUBBLE)}<span>${
    old.length === 1 ? "1 comment" : `${old.length} comments`
  } about earlier wording</span>${freshText(fresh)}`;
  return button;
}

/** "2 new replies", or nothing. @param {number} count */
function freshText(count) {
  if (!count) return "";
  return `<span class="fresh">${count === 1 ? "1 new reply" : `${count} new replies`}</span>`;
}

/** How many new replies each lesson has. @returns {Map<string, number>} */
function newReplies() {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const record of standing()) {
    const { lessonId } = record.comment.context;
    const fresh = unread(threadOf(record)).length;
    if (!fresh || typeof lessonId !== "string") continue;
    counts.set(lessonId, (counts.get(lessonId) ?? 0) + fresh);
  }
  return counts;
}

async function reload() {
  const before = JSON.stringify([...newReplies()]);
  records = await commentStore.all();
  draw();
  sheet?.refresh();
  if (JSON.stringify([...newReplies()]) !== before) watcher();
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
    // Slides that are not showing hold no text the learner saw. What is chosen ends before them.
    if (part.classList.contains("off")) {
      if (start < 0) continue;
      break;
    }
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
    return openSheet(at.card, at.quote);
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
  const button = element.closest("[data-earlier]");
  openThreads(
    button instanceof HTMLElement
      ? (button.dataset.earlier ?? "").split(" ")
      : under(element),
  );
}

/** Show the threads of these comments, one at a time. @param {string[]} ids */
function openThreads(ids) {
  if (sheet || !ids.length) return;
  const from = document.activeElement;
  sheet = threadSheet({
    ids,
    find: (id) => records.find((record) => record.id === id),
    earlier: (id) => earlier.has(id),
    drafts,
    async change(id, change, done) {
      await commentStore.update(id, (now) => now && change(now));
      await reload();
      said.textContent = done;
      sync.push();
    },
    closed(id) {
      sheet = null;
      hideBar();
      const back = [
        surface?.querySelector(`[data-comment="${CSS.escape(id)}"][tabindex]`),
        document.querySelector(`[data-action="thread:${CSS.escape(id)}"]`),
        from?.isConnected ? from : null,
      ].find((element) => element instanceof HTMLElement);
      if (back instanceof HTMLElement) back.focus({ preventScroll: true });
    },
  });
}

/**
 * The sheet for a new comment.
 * @param {HTMLElement} card
 * @param {Quote} at
 */
function openSheet(card, at) {
  const where = place;
  if (!where || sheet) return;
  const { lesson, path } = where;
  const cardId = card.dataset.card ?? "";
  const key = `${cardId}:${at.paragraph}:${at.start}:${at.quote}`;
  let saved = false;
  const dialog = document.createElement("dialog");
  sheet = { refresh() {}, close: () => dialog.close() };
  dialog.className = "sheet commentsheet";
  dialog.setAttribute("aria-labelledby", "comment-title");
  dialog.innerHTML = `<form><h2 id="comment-title">New comment</h2><blockquote>${escape(at.quote)}</blockquote><textarea maxlength="${MAX_COMMENT}" rows="4" placeholder="Leave comment for your agent" aria-label="Comment for your agent">${escape(
    drafts.get(key) ?? "",
  )}</textarea><p class="how left" aria-live="polite"></p><div class="choices"><button type="submit" class="go">Save</button><button type="button" class="go quiet" data-sheet="cancel">Cancel</button></div></form>`;
  const field = /** @type {HTMLTextAreaElement} */ (
    dialog.querySelector("textarea")
  );

  const save = async () => {
    const body = field.value.trim();
    if (!body || saved) return;
    saved = true;
    drafts.delete(key);
    const id = crypto.randomUUID();
    const comment = cardComment(lesson, cardId, at, body, {
      id,
      writtenAt: Date.now(),
      path,
    });
    await commentStore.update(id, () => ({
      id,
      comment,
      sent: false,
      change: "save",
      problem: null,
      steps: [],
    }));
    dialog.close();
    await reload();
    said.textContent = "Comment saved.";
    const highlight = surface?.querySelector(
      `[data-comment="${CSS.escape(id)}"][tabindex]`,
    );
    if (highlight instanceof HTMLElement) {
      highlight.focus({ preventScroll: true });
    }
    sync.push();
  };

  dialog.addEventListener("input", () => counted(dialog));
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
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
    if (!target.closest('[data-sheet="cancel"]')) return;
    field.value = "";
    dialog.close();
  });
  dialog.addEventListener("close", () => {
    // Keep what was typed, so closing the sheet by accident loses nothing.
    if (!saved && field.value.trim()) drafts.set(key, field.value);
    else drafts.delete(key);
    dialog.remove();
    sheet = null;
    getSelection()?.removeAllRanges();
    hideBar();
  });
  counted(dialog);
  document.body.append(dialog);
  dialog.showModal();
  field.focus();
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
  /**
   * Who is here. A guest sees no comments and leaves none. Without a connection the page cannot tell,
   * and `away` says that this device keeps somebody's lessons.
   * @param {boolean} signedIn
   * @param {boolean} [away]
   */
  setSignedIn(signedIn, away = false) {
    mine = signedIn || away;
    sync.setEnabled(signedIn);
  },
  /** Read this device, so the first Card is drawn with its highlights. */
  load: reload,
  sync: () => sync.sync(),
  /** @param {() => void} changed  The number of new replies changed */
  watch(changed) {
    watcher = changed;
  },
  /** "2 new replies" for a lesson as HTML, or nothing. @param {string} lessonId */
  fresh: (lessonId) => freshText(newReplies().get(lessonId) ?? 0),
  /**
   * What the overview lists: the threads with new replies, and those whose Card is gone.
   * @param {Lesson} lesson
   */
  listed(lesson) {
    const all = placed(lesson, standing(), readParts(lesson));
    earlier = new Set(
      all.filter(({ span }) => !span).map(({ record }) => record.id),
    );
    return all.flatMap(({ record, cardId }) => {
      const thread = threadOf(record);
      const fresh = freshText(unread(thread).length);
      if (!fresh && cardId !== null) return [];
      return { id: record.id, body: thread.body, fresh, gone: cardId === null };
    });
  },
  open: openThreads,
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
      ({ change, problem, steps }) =>
        (change && !problem) || steps?.some((step) => !step.problem),
    );
    if (waiting) return false;
    await commentStore.forget("all");
    drafts.clear();
    await reload();
    return true;
  },
};
