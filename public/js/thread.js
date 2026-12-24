// @ts-check
// The sheet that shows a comment with its replies. The learner replies, settles the thread, edits their
// own words and deletes any message. What an agent wrote is plain text: nothing in it is a link, a
// picture or a button.
import {
  threadOf,
  unread,
  withStep,
} from "../../src/client/comments/thread.js";
import { CLOSE, escape, icon } from "../../src/client/ui/controls.js";
import { MAX_COMMENT } from "../../src/shared/comments/comment.js";

/** @typedef {import("../../src/client/comments/store.js").CommentRecord} CommentRecord */
/** @typedef {import("../../src/client/comments/thread.js").Thread} Thread */
/** @typedef {import("../../src/client/comments/thread.js").Step} Step */
/** @typedef {import("../../src/shared/api/v1.d.ts").ThreadMessage} ThreadMessage */

/**
 * @typedef {object} Threads
 * @property {string[]} ids  The comments to go through
 * @property {(id: string) => CommentRecord | undefined} find
 * @property {(id: string) => boolean} earlier  Whether its words are not in the lesson anymore
 * @property {Map<string, string>} drafts
 * @property {(id: string, change: (now: CommentRecord) => CommentRecord, done: string) => Promise<void>} change
 *   Store a change, tell a screen reader, and send it
 * @property {(id: string) => void} closed
 */

/** Say how much room is left near the end, and allow saving only a text. @param {HTMLElement} sheet */
export function counted(sheet) {
  const field = sheet.querySelector("textarea");
  if (!field) return;
  const left = MAX_COMMENT - field.value.length;
  const note = sheet.querySelector(".left");
  if (note) note.textContent = left <= 100 ? `${left} left` : "";
  const save = sheet.querySelector('button[type="submit"]');
  if (save instanceof HTMLButtonElement) save.disabled = !field.value.trim();
}

/** What a comment is about. @param {string|null} quote */
export function aboutView(quote) {
  return quote === null
    ? '<p class="how">About the whole lesson</p>'
    : `<blockquote>${escape(quote)}</blockquote>`;
}

/** @param {number} time */
function when(time) {
  const date = new Date(time);
  const today = date.toDateString() === new Date().toDateString();
  return today
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The learner's comment as the first message of its thread. @param {Thread} thread @returns {ThreadMessage} */
function opening({ id, body, writtenAt }) {
  return {
    id,
    from: "learner",
    agent: null,
    label: null,
    body,
    writtenAt,
    changedAt: writtenAt,
  };
}

/** @param {Threads} threads */
export function threadSheet({ ids, find, earlier, drafts, change, closed }) {
  let index = 0;
  /** The message being edited, or asked about before it is deleted. @type {{ do: "edit" | "delete", id: string }|null} */
  let on = null;
  /** Replies that were new when the thread was opened. @type {Set<string>} */
  let fresh = new Set();
  const dialog = document.createElement("dialog");
  dialog.className = "sheet commentsheet threadsheet";
  dialog.setAttribute("aria-labelledby", "comment-title");

  const field = () =>
    /** @type {HTMLTextAreaElement|null} */ (dialog.querySelector("textarea"));
  const draftKey = () => (on ? `edit:${on.id}` : `reply:${ids[index]}`);

  /** Keep what was typed, so closing the sheet by accident loses nothing. */
  const keep = () => {
    const typed = field();
    if (!typed) return;
    const { value } = typed;
    if (value.trim() && value !== typed.dataset.was) {
      drafts.set(draftKey(), value);
    } else drafts.delete(draftKey());
  };

  /** @param {Step} step @param {string} done */
  const take = (step, done) =>
    change(
      ids[index],
      (now) => ({ ...now, steps: withStep(now.steps ?? [], step) }),
      done,
    );
  const key = () => crypto.randomUUID();

  /** @param {ThreadMessage} message @param {CommentRecord} record */
  const row = (message, record) => {
    const { id, from, agent, label, body } = message;
    const learner = from === "learner";
    const by = learner
      ? "You"
      : `${escape(agent ?? "")}<span class="how">, through ${escape(label ?? "a label")}</span>`;
    const isNew = fresh.has(id) ? '<span class="fresh">New</span>' : "";
    const head = `<div class="by"><strong>${by}</strong> <span class="how">${when(
      message.writtenAt,
    )}</span>${isNew}`;
    if (on?.id === id && on.do === "edit") {
      const text = drafts.get(`edit:${id}`) ?? body;
      return `<li>${head}</div><textarea maxlength="${MAX_COMMENT}" rows="4" aria-label="Your text" data-was="${escape(body)}">${escape(
        text,
      )}</textarea><p class="how left" aria-live="polite"></p><div class="choices"><button type="submit" class="go">Save</button><button type="button" class="go quiet" data-sheet="back">Cancel</button></div></li>`;
    }
    const text = `<p class="body">${escape(body)}</p>`;
    if (on?.id === id) {
      const all = id === record.id && threadOf(record).replies.length > 0;
      return `<li>${head}</div>${text}<p class="sure">Delete this ${
        id === record.id ? "comment" : "reply"
      }${all ? " and its replies" : ""} for good?</p><div class="choices"><button type="button" class="go bad" data-sheet="yes">Delete</button><button type="button" class="go quiet" data-sheet="back">Keep it</button></div></li>`;
    }
    const actions = on
      ? ""
      : `<span class="acts">${
          learner
            ? `<button type="button" class="textbtn" data-sheet="edit:${escape(id)}" aria-label="Edit your ${id === record.id ? "comment" : "reply"}">Edit</button>`
            : ""
        }<button type="button" class="textbtn" data-sheet="delete:${escape(id)}" aria-label="Delete ${
          learner
            ? `your ${id === record.id ? "comment" : "reply"}`
            : `the reply by ${escape(agent ?? "")}`
        }">Delete</button></span>`;
    const refused =
      id === record.id
        ? record.problem
        : record.steps?.find((step) => "replyId" in step && step.replyId === id)
            ?.problem;
    const problem = refused
      ? `<p class="notice bad" role="alert">${escape(refused)}</p>`
      : "";
    return `<li>${head}${actions}</div>${text}${problem}</li>`;
  };

  const paint = () => {
    const record = find(ids[index]);
    if (!record) return dialog.close();
    const thread = threadOf(record);
    const many = ids.length > 1;
    const title = many ? `Comment ${index + 1} of ${ids.length}` : "Comment";
    const words = `${
      earlier(record.id)
        ? '<p class="how">About earlier wording, which the lesson does not have anymore:</p>'
        : ""
    }${aboutView(thread.quote)}`;
    const rows = [opening(thread), ...thread.replies]
      .map((message) => row(message, record))
      .join("");
    const isSettled = thread.settledAt !== null;
    const settled = isSettled
      ? `<p class="how">Settled${
          thread.settledBy ? ` by ${escape(thread.settledBy)}` : ""
        }. A reply opens it again.</p>`
      : "";
    const waits =
      (record.change && !record.problem) ||
      record.steps?.some((step) => step.kind !== "read" && !step.problem)
        ? '<p class="how">Saved on this device. It is sent when there is a connection.</p>'
        : "";
    const next = many
      ? '<button type="button" class="go quiet" data-sheet="next">Next</button>'
      : "";
    const answer = on
      ? ""
      : `<textarea maxlength="${MAX_COMMENT}" rows="2" placeholder="Reply" aria-label="Reply" data-was="">${escape(
          drafts.get(`reply:${record.id}`) ?? "",
        )}</textarea><p class="how left" aria-live="polite"></p><div class="choices"><button type="submit" class="go">Reply</button><button type="button" class="go quiet" data-sheet="settle">${
          isSettled ? "Open again" : "Settle"
        }</button>${next}</div>`;
    const top = dialog.querySelector(".thread")?.scrollTop;
    dialog.innerHTML = `<form><div class="threadhead"><h2 id="comment-title" tabindex="-1">${title}</h2><button type="button" class="close" data-sheet="close" aria-label="Close">${icon(
      CLOSE,
    )}</button></div>${words}<ol class="thread" tabindex="-1">${rows}</ol>${settled}${waits}${answer}</form>`;
    const list = dialog.querySelector(".thread");
    if (list && top !== undefined) list.scrollTop = top;
    counted(dialog);
  };

  /** Show the thread at `index`, from its first new reply on, and record that the learner saw it. */
  const show = () => {
    on = null;
    const record = find(ids[index]);
    const news = record ? unread(threadOf(record)) : [];
    fresh = new Set(news.map(({ id }) => id));
    paint();
    const list = dialog.querySelector(".thread");
    const first =
      list?.querySelector("li:has(.fresh)") ?? list?.lastElementChild;
    if (list && first instanceof HTMLElement) {
      list.scrollTop =
        first.offsetTop - /** @type {HTMLElement} */ (list).offsetTop;
    }
    if (news.length) {
      const at = Math.max(...news.map(({ writtenAt }) => writtenAt));
      take({ key: key(), kind: "read", at }, "");
    }
  };

  /** Back to reading, with the keyboard where the thread is. */
  const reading = () => {
    on = null;
    paint();
    /** @type {HTMLElement|null} */ (dialog.querySelector("h2"))?.focus();
  };

  const submit = async () => {
    const body = field()?.value.trim();
    const record = find(ids[index]);
    if (!body || !record) return;
    drafts.delete(draftKey());
    const edited = on?.id;
    on = null;
    // It is taken: a sheet that closes now must not keep it as a draft.
    const typed = field();
    if (typed) typed.value = "";
    if (!edited) {
      const step = /** @type {Step} */ ({
        key: key(),
        kind: "reply",
        replyId: key(),
        body,
        writtenAt: Date.now(),
      });
      await take(step, "Reply saved.");
      const list = dialog.querySelector(".thread");
      if (list) list.scrollTop = list.scrollHeight;
    } else if (edited === record.id) {
      if (body !== record.comment.body || record.problem) {
        await change(
          edited,
          (now) => ({
            ...now,
            comment: { ...now.comment, body },
            change: "save",
            problem: null,
          }),
          "Comment saved.",
        );
      }
    } else {
      await take(
        { key: key(), kind: "edit", replyId: edited, body },
        "Reply saved.",
      );
    }
    if (dialog.open) reading();
  };

  const remove = async () => {
    const id = on?.id;
    on = null;
    if (!id) return;
    if (id !== ids[index]) {
      await take({ key: key(), kind: "remove", replyId: id }, "Reply deleted.");
      return reading();
    }
    drafts.delete(`reply:${id}`);
    dialog.close();
    await change(
      id,
      (now) => ({ ...now, change: "delete", problem: null }),
      "Comment deleted.",
    );
  };

  /** @param {string} action */
  const act = (action) => {
    const [verb, id] = action.split(":");
    keep();
    switch (verb) {
      case "close":
        return dialog.close();
      case "next":
        index = (index + 1) % ids.length;
        show();
        return /** @type {HTMLElement|null} */ (
          dialog.querySelector("h2")
        )?.focus();
      case "edit":
      case "delete":
        on = { do: verb, id };
        paint();
        /** @type {HTMLElement|null} */ (
          dialog.querySelector(
            verb === "edit" ? "textarea" : '[data-sheet="back"]',
          )
        )?.focus();
        // The buttons under it too, which focus alone would leave out of view.
        return dialog
          .querySelector("li:has(.choices)")
          ?.scrollIntoView({ block: "nearest" });
      case "back":
        if (on) drafts.delete(`edit:${on.id}`);
        return reading();
      case "yes":
        return remove();
      case "settle": {
        const record = find(ids[index]);
        if (!record) return;
        const settled = threadOf(record).settledAt === null;
        dialog.close();
        return take(
          { key: key(), kind: "settled", settled, at: Date.now() },
          settled ? "Settled." : "Open again.",
        );
      }
    }
  };

  dialog.addEventListener("input", () => counted(dialog));
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
  });
  dialog.addEventListener("submit", (event) => {
    event.preventDefault();
    submit();
  });
  dialog.addEventListener("click", (event) => {
    const button = /** @type {Element} */ (event.target).closest(
      "[data-sheet]",
    );
    if (button instanceof HTMLElement) act(button.dataset.sheet ?? "");
  });
  dialog.addEventListener("close", () => {
    keep();
    dialog.remove();
    closed(ids[index]);
  });
  document.body.append(dialog);
  dialog.showModal();
  show();
  // The thread is read first, and a phone would cover it with the keyboard.
  /** @type {HTMLElement|null} */ (dialog.querySelector("h2"))?.focus();

  return {
    /** Something changed in the store, such as a reply that arrived. Never under the learner's hands. */
    refresh() {
      if (!dialog.open || on) return;
      const typed = field();
      const typing = typed !== null && document.activeElement === typed;
      const caret = typed?.selectionStart ?? 0;
      keep();
      paint();
      if (!typing) return;
      const again = field();
      again?.focus();
      again?.setSelectionRange(caret, caret);
    },
    close: () => dialog.close(),
  };
}
