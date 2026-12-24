// @ts-check
// Comments on a Card: highlighting text shows a small toolbar with a speech bubble and copy, the
// commented text stays highlighted, and choosing it opens the thread: public/js/thread.js. A Question
// has a button for them under it, and the whole lesson has one on its overview. The toolbar
// and the sheet live outside the surface, so a redraw never takes away what the learner is writing.
import {
  CARD,
  cardComment,
  findQuote,
  LESSON,
  lessonComment,
  partStart,
  placed,
  QUESTION,
  questionComment,
  quoteAt,
} from "../../src/client/comments/place.js";
import { commentStore } from "../../src/client/comments/store.js";
import { createCommentSync } from "../../src/client/comments/sync.js";
import { threadOf, unread } from "../../src/client/comments/thread.js";
import { CHECK, escape, icon } from "../../src/client/ui/controls.js";
import { MAX_COMMENT } from "../../src/shared/comments/comment.js";
import {
  cardFlow,
  question as findQuestion,
} from "../../src/shared/lessons/lesson.js";
import { renderMarkup } from "../../src/shared/lessons/markup.js";
import { quotedText } from "../../src/shared/lessons/quote.js";
import { aboutView, counted, threadSheet } from "./thread.js";

/** @typedef {import("../../src/shared/lessons/types.js").Lesson} Lesson */
/** @typedef {import("../../src/client/comments/store.js").CommentRecord} CommentRecord */
/** @typedef {NonNullable<ReturnType<typeof quoteAt>>} Quote */
/** What a new comment is about. @typedef {{ key: string, quote: string | null, make: (body: string, made: import("../../src/client/comments/place.js").Made) => import("../../src/client/comments/place.js").Comment }} Subject */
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
        if ("quote" in part) {
          return part.quote.text.map((words) => shown(quotedText(words)));
        }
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
    all.filter((one) => one.earlier).map(({ record }) => record.id),
  );
  /** @param {string} which @param {string} [id] */
  const on = (which, id) =>
    all.filter((one) => one.record.comment.surface === which && one.id === id);
  for (const card of surface.querySelectorAll("[data-card]")) {
    if (!(card instanceof HTMLElement)) continue;
    unmark(card);
    const here = on(CARD, card.dataset.card);
    // After a wrong answer the first paragraph stands on top, so the words are looked for as they are here.
    const parts = texts(partsOf(card));
    for (const { record, span } of here) {
      const now = span && findQuote(parts, record.comment);
      if (now) mark(card, record, now);
    }
    const old = here.filter(({ span }) => !span).map(({ record }) => record);
    if (old.length && card.classList.contains("cardbody")) {
      card.append(threadsButton(old, " about earlier wording"));
    }
  }
  for (const slot of surface.querySelectorAll("[data-question]")) {
    if (!(slot instanceof HTMLElement)) continue;
    const here = on(QUESTION, slot.dataset.question);
    fill(slot, [
      ...(here.length ? [threadsButton(here.map(({ record }) => record))] : []),
      ...(place.write ? [writeButton("Comment on this question")] : []),
    ]);
  }
  const whole = surface.querySelector("[data-lesson]");
  if (whole instanceof HTMLElement) drawLesson(whole, place.write, all);
}

/**
 * On the overview: the comments on the whole lesson, the threads with new replies, and those whose Card
 * or Question is gone.
 * @param {HTMLElement} section
 * @param {boolean} write
 * @param {ReturnType<typeof placed<CommentRecord>>} all
 */
function drawLesson(section, write, all) {
  section.hidden = !write;
  if (!write) return section.replaceChildren();
  const rows = all.flatMap(({ record, id }) => {
    const { surface: which } = record.comment;
    const thread = threadOf(record);
    const fresh = freshText(unread(thread).length);
    const settled = thread.settledAt !== null;
    if (which !== LESSON && !fresh && id !== null) return [];
    const note =
      fresh ||
      (id === null
        ? `<span class="how">About a ${which === CARD ? "card" : "question"} that is gone</span>`
        : settled
          ? '<span class="how">Settled</span>'
          : "");
    const html = `<li><button type="button" class="thread" data-threads="${escape(record.id)}"><span class="what">${escape(
      thread.body,
    )}</span>${note}</button></li>`;
    return { html, last: settled && !fresh };
  });
  const list = [
    ...rows.filter(({ last }) => !last),
    ...rows.filter(({ last }) => last),
  ].map(({ html }) => html);
  const head = document.createElement("div");
  head.className = "factshead";
  head.innerHTML = "<strong>Comments</strong>";
  head.append(writeButton("Comment on this lesson"));
  const threads = document.createElement("ul");
  threads.className = "threads";
  threads.innerHTML = list.join("");
  fill(section, list.length ? [head, threads] : [head]);
}

/** Leave what is the same alone, so the keyboard stays where it is. @param {HTMLElement} at @param {HTMLElement[]} nodes */
function fill(at, nodes) {
  const now = [...at.children];
  if (
    now.length === nodes.length &&
    nodes.every((node, index) => node.isEqualNode(now[index]))
  ) {
    return;
  }
  at.replaceChildren(...nodes);
}

/** @param {string} label */
function writeButton(label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "textbtn";
  button.dataset.write = "";
  button.textContent = label;
  return button;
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

/**
 * The way to the threads that no highlight stands for: those on a Question, and those about words that a
 * correction took out of a Card.
 * @param {CommentRecord[]} of
 * @param {string} [about]
 */
function threadsButton(of, about = "") {
  const fresh = of.reduce(
    (sum, record) => sum + unread(threadOf(record)).length,
    0,
  );
  const button = document.createElement("button");
  button.type = "button";
  button.className = "textbtn earlier";
  button.dataset.threads = of.map(({ id }) => id).join(" ");
  button.innerHTML = `${icon(BUBBLE)}<span>${
    of.length === 1 ? "1 comment" : `${of.length} comments`
  }${about}</span>${freshText(fresh)}`;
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
    return openSheet(aboutCard(at.card.dataset.card ?? "", at.quote));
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
  if (element.closest("[data-write]")) {
    const question = element.closest("[data-question]");
    return openSheet(
      question instanceof HTMLElement
        ? aboutQuestion(question.dataset.question ?? "")
        : aboutLesson(),
    );
  }
  const button = element.closest("[data-threads]");
  openThreads(
    button instanceof HTMLElement
      ? (button.dataset.threads ?? "").split(" ")
      : under(element),
  );
}

/** What stands for a comment on the page. @param {string} id */
function markOf(id) {
  const name = CSS.escape(id);
  const found = surface?.querySelector(
    `[data-comment="${name}"][tabindex], [data-threads~="${name}"]`,
  );
  return found instanceof HTMLElement ? found : null;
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
      const back = markOf(id) ?? (from?.isConnected ? from : null);
      if (back instanceof HTMLElement) back.focus({ preventScroll: true });
    },
  });
}

/** @param {string} cardId @param {Quote} at @returns {Subject|null} */
function aboutCard(cardId, at) {
  if (!place) return null;
  const { lesson } = place;
  return {
    key: `${cardId}:${at.paragraph}:${at.start}:${at.quote}`,
    quote: at.quote,
    make: (body, made) => cardComment(lesson, cardId, at, body, made),
  };
}

/** @param {string} id @returns {Subject|null} */
function aboutQuestion(id) {
  const lesson = place?.lesson;
  const question = lesson && findQuestion(lesson, id);
  if (!question) return null;
  return {
    key: `question:${id}`,
    quote: question.stem,
    make: (body, made) => questionComment(lesson, question, body, made),
  };
}

/** @returns {Subject|null} */
function aboutLesson() {
  if (!place) return null;
  const { lesson } = place;
  return {
    key: `lesson:${lesson.lessonId}`,
    quote: null,
    make: (body, made) => lessonComment(lesson, body, made),
  };
}

/** The sheet for a new comment. @param {Subject|null} about */
function openSheet(about) {
  if (!place || !about || sheet) return;
  const { path } = place;
  const { key, quote, make } = about;
  let saved = false;
  const dialog = document.createElement("dialog");
  sheet = { refresh() {}, close: () => dialog.close() };
  dialog.className = "sheet commentsheet";
  dialog.setAttribute("aria-labelledby", "comment-title");
  dialog.innerHTML = `<form><h2 id="comment-title">New comment</h2>${aboutView(quote)}<textarea maxlength="${MAX_COMMENT}" rows="4" placeholder="Leave comment for your agent" aria-label="Comment for your agent">${escape(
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
    const comment = make(body, { id, writtenAt: Date.now(), path });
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
    markOf(id)?.focus({ preventScroll: true });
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
  /** Show the comments on what was just drawn in `root`. @param {HTMLElement} root @param {Place} where */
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
