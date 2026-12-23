// @ts-check
// How the labels read in Settings. Every name is the learner's own text, so it is always escaped.
import { MAX_LABEL_NAME } from "../../shared/agents/label.js";
import { CHEVRON, escape, icon } from "../ui/controls.js";

/** @typedef {import("./labels.js").AgentLabel} AgentLabel */
/** @typedef {import("./labels.js").FormerLabel} FormerLabel */
/** @typedef {import("./labels.js").AgentChange} AgentChange */
/** @typedef {import("./labels.js").ThreadChange} ThreadChange */
/** @typedef {import("./labels.js").NoteChange} NoteChange */
/** @typedef {"hour" | "day" | "week" | "all"} Span */

/**
 * @typedef {{
 *   labels: AgentLabel[] | null,
 *   former: FormerLabel[],
 *   undo: { id: string, span: Span, since: number, lessons: AgentChange[] | null, threads: ThreadChange[], notes: NoteChange[] } | null,
 *   done: string | null,
 *   max: number,
 *   open: string | null,
 *   confirm: "replace" | "off" | null,
 *   copied: string | null,
 *   made: string | null,
 *   problem: string | null,
 *   busy: boolean,
 * }} LabelsState
 */

/** How far back an undo can go. @type {ReadonlyArray<{ id: Span, label: string, ms: number }>} */
export const SPANS = [
  { id: "hour", label: "the last hour", ms: 3_600_000 },
  { id: "day", label: "the last 24 hours", ms: 86_400_000 },
  { id: "week", label: "the last 7 days", ms: 7 * 86_400_000 },
  { id: "all", label: "all time", ms: Infinity },
];

const ACTIONS = {
  add: "added",
  update: "updated",
  tags: "tags changed",
  archive: "archive changed",
  delete: "deleted",
  reply: "replied",
  settle: "settled or opened",
  note: "saved",
  retire: "retired",
};

/** @param {number} count @param {string} thing */
function several(count, thing) {
  return count === 1 ? `1 ${thing}` : `${count} ${thing}s`;
}

/** "a, b and c". @param {string[]} parts */
export function listed(parts) {
  const last = parts.at(-1) ?? "";
  return parts.length > 1
    ? `${parts.slice(0, -1).join(", ")} and ${last}`
    : last;
}

/** "3 lessons and 1 comment", without what there is none of. @param {number} lessons @param {number} comments @param {number} notes */
function amount(lessons, comments, notes) {
  return listed([
    ...(lessons ? [several(lessons, "lesson")] : []),
    ...(comments ? [several(comments, "comment")] : []),
    ...(notes ? [several(notes, "note")] : []),
  ]);
}

/** What the changes that stand with this label are about, or "" for none. @param {AgentLabel | FormerLabel} label */
const changed = ({ lessonsChanged, threadsChanged, notesChanged }) =>
  amount(lessonsChanged, threadsChanged, notesChanged);

/** @param {number} time */
function day(time) {
  return new Date(time).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/** What a label has done so far. @param {AgentLabel} label */
export function labelFacts(label) {
  if (label.lastUsedAt === null) {
    return "Not used yet";
  }
  const used = `Used ${day(label.lastUsedAt)}`;
  return changed(label) ? `${used}, ${changed(label)} changed` : used;
}

/** The start of a comment, enough to know it by. @param {string} text */
function start(text) {
  return text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text;
}

/**
 * What a label changed, and the button that undoes it. The list is what the learner agrees to.
 * @param {string} name
 * @param {NonNullable<LabelsState["undo"]>} undo
 * @param {boolean} busy
 */
function undoPanel(name, { span, lessons, threads, notes }, busy) {
  const off = busy ? " disabled" : "";
  const spans = SPANS.map(
    ({ id, label }) =>
      `<option value="${id}"${id === span ? " selected" : ""}>${label}</option>`,
  ).join("");
  const pick = `<label class="since">Changes from <select data-key="since"${off}>${spans}</select></label>`;
  let list = '<p class="how">Looking…</p>';
  const any =
    lessons !== null && lessons.length + threads.length + notes.length > 0;
  if (any) {
    /** @param {string} what @param {AgentChange | ThreadChange | NoteChange} change */
    const row = (what, { actions, agents }) =>
      `<li><strong>${escape(what)}</strong> <span class="how">${actions
        .map((action) => ACTIONS[action])
        .join(", ")} by ${escape(agents.join(", "))}</span></li>`;
    const rows = [
      ...lessons.map((change) =>
        row(change.title ?? "A lesson that is gone", change),
      ),
      ...threads.map((change) =>
        row(`Your comment “${start(change.body)}”`, change),
      ),
      ...notes.map((change) => row(`The note “${start(change.body)}”`, change)),
    ];
    const lessonsBack = lessons.length
      ? "<p>Each lesson goes back to how it was before these changes. If you or another agent changed the same tags or text since, that goes back too. Lessons it added move to your deleted lessons.</p>"
      : "";
    const threadsBack = threads.length
      ? "<p>Its replies to your comments are removed. What you wrote stays.</p>"
      : "";
    const notesBack = notes.length
      ? "<p>Notes it saved are removed. Notes it replaced or retired stand again.</p>"
      : "";
    list = `<ul class="changed" tabindex="0" aria-label="What ${escape(name)} changed">${rows.join(
      "",
    )}</ul>${lessonsBack}${threadsBack}${notesBack}`;
  } else if (lessons) list = "<p>It changed nothing in that time.</p>";
  const yes = any
    ? `<button type="button" class="go" data-agent="undo-yes" data-key="undo-yes"${off}>${
        busy
          ? "Undoing…"
          : `Undo in ${amount(lessons.length, threads.length, notes.length)}`
      }</button>`
    : "";
  return `<div class="undo">${pick}${list}<div class="choices">${yes}<button type="button" class="go quiet" data-agent="undo-no" data-key="undo-no"${off}>Cancel</button></div></div>`;
}

/** @param {FormerLabel} label @param {LabelsState} state */
function formerRow(label, state) {
  const id = escape(label.id);
  const open = state.undo?.id === label.id ? state.undo : null;
  return `<li data-label="${id}"><div class="head"><span class="name"><span><strong>${escape(
    label.name,
  )}</strong><span class="how">Off since ${day(label.turnedOffAt)}, ${changed(
    label,
  )} changed</span></span></span>${
    open
      ? ""
      : `<button type="button" class="go quiet" data-agent="undo" data-key="undo:${id}" aria-label="Undo changes by ${escape(
          label.name,
        )}">Undo changes</button>`
  }</div>${open ? `<div class="details">${undoPanel(label.name, open, state.busy)}</div>` : ""}</li>`;
}

/**
 * @param {AgentLabel} label
 * @param {LabelsState} state
 */
function details(label, state) {
  const name = escape(label.name);
  const off = state.busy ? " disabled" : "";
  const intro =
    state.made === label.id
      ? "Paste this to your agent. It then knows how to reach your lessons."
      : `Made ${day(label.createdAt)}. What your agent needs to know:`;
  const ask =
    state.confirm === "off"
      ? {
          text: `Turn off ${name}? An agent that uses it stops working at once.`,
          yes: "Turn off",
        }
      : state.confirm === "replace"
        ? {
            text: `Replace ${name}? The old label stops working, and your agent needs the new prompt.`,
            yes: "Replace",
          }
        : null;
  const actions = ask
    ? `<p class="ask">${ask.text}</p><div class="choices"><button type="button" class="go" data-agent="yes" data-key="yes"${off}>${ask.yes}</button><button type="button" class="go quiet" data-agent="no" data-key="no"${off}>Cancel</button></div>`
    : `<div class="choices"><button type="button" class="go quiet" data-agent="replace" data-key="replace"${off}>Replace</button><button type="button" class="go quiet" data-agent="off" data-key="off"${off}>Turn off</button>${
        changed(label)
          ? `<button type="button" class="go quiet" data-agent="undo" data-key="undo:${escape(label.id)}"${off}>Undo changes</button>`
          : ""
      }</div>`;
  if (state.undo?.id === label.id) {
    return `<div class="details" id="label-${escape(label.id)}">${undoPanel(label.name, state.undo, state.busy)}</div>`;
  }
  return `<div class="details" id="label-${escape(label.id)}"><p>${intro}</p><pre class="prompt-text" tabindex="0" aria-label="Prompt for ${name}">${escape(
    label.prompt,
  )}</pre>${actions}</div>`;
}

/**
 * @param {AgentLabel} label
 * @param {LabelsState} state
 */
function row(label, state) {
  const id = escape(label.id);
  const open = state.open === label.id;
  return `<li data-label="${id}"><div class="head"><button type="button" class="name" data-agent="open" data-key="open:${id}" aria-expanded="${open}"${
    open ? ` aria-controls="label-${id}"` : ""
  }>${icon(CHEVRON)}<span><strong>${escape(
    label.name,
  )}</strong><span class="how">${labelFacts(
    label,
  )}</span></span></button><button type="button" class="go quiet" data-agent="copy" data-key="copy:${id}" aria-label="Copy the prompt for ${escape(
    label.name,
  )}">${state.copied === label.id ? "Copied" : "Copy prompt"}</button></div>${
    open ? details(label, state) : ""
  }</li>`;
}

/** @param {LabelsState} state */
export function labelsView(state) {
  const problem = state.problem
    ? `<p class="notice bad" role="alert">${escape(state.problem)}</p>`
    : "";
  if (!state.labels) {
    return problem
      ? `${problem}<div class="choices"><button type="button" class="go quiet" data-agent="again" data-key="again">Try again</button></div>`
      : '<p class="how">Loading your labels…</p>';
  }
  const rows = state.labels.map((label) => row(label, state)).join("");
  const list = rows ? `<ul class="labels">${rows}</ul>` : "";
  const done = state.done ? `<p class="notice">${escape(state.done)}</p>` : "";
  const former = state.former.length
    ? `<h3>Turned off</h3><ul class="labels">${state.former
        .map((label) => formerRow(label, state))
        .join("")}</ul>`
    : "";
  const form =
    state.labels.length < state.max
      ? `<form><input id="label-name" type="text" maxlength="${MAX_LABEL_NAME}" enterkeyhint="done" autocomplete="off" placeholder="Such as ChatGPT" aria-label="Name for a new label" data-key="name"><button class="go" data-key="make"${
          state.busy ? " disabled" : ""
        }>Make label</button></form>`
      : `<p>You have ${state.max} labels, the most an account can have. Turn one off to make another.</p>`;
  return `${done}${list}${problem}${form}${former}`;
}
