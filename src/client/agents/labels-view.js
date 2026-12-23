// @ts-check
// How the labels read in Settings. Every name is the learner's own text, so it is always escaped.
import { MAX_LABEL_NAME } from "../../shared/agents/label.js";
import { CHEVRON, escape, icon } from "../ui/controls.js";

/** @typedef {import("./labels.js").AgentLabel} AgentLabel */
/** @typedef {import("./labels.js").FormerLabel} FormerLabel */
/** @typedef {import("./labels.js").AgentChange} AgentChange */
/** @typedef {"hour" | "day" | "week" | "all"} Span */

/**
 * @typedef {{
 *   labels: AgentLabel[] | null,
 *   former: FormerLabel[],
 *   undo: { id: string, span: Span, since: number, lessons: AgentChange[] | null } | null,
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
  tags: "tagged",
  archive: "archived or brought back",
  delete: "deleted",
};

/** @param {number} count */
function lessons(count) {
  return count === 1 ? "1 lesson" : `${count} lessons`;
}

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
  if (!label.lessonsChanged) return used;
  return `${used}, ${lessons(label.lessonsChanged)} changed`;
}

/**
 * What a label changed, and the button that undoes it. The list is what the learner agrees to.
 * @param {string} name
 * @param {NonNullable<LabelsState["undo"]>} undo
 * @param {boolean} busy
 */
function undoPanel(name, { span, lessons: changed }, busy) {
  const off = busy ? " disabled" : "";
  const spans = SPANS.map(
    ({ id, label }) =>
      `<option value="${id}"${id === span ? " selected" : ""}>${label}</option>`,
  ).join("");
  const pick = `<label class="since">Changes from <select data-key="since"${off}>${spans}</select></label>`;
  let list = '<p class="how">Looking…</p>';
  if (changed?.length) {
    const rows = changed.map(
      ({ title, actions, agents }) =>
        `<li><strong>${escape(title ?? "A lesson that is gone")}</strong> <span class="how">${actions
          .map((action) => ACTIONS[action])
          .join(", ")} by ${escape(agents.join(", "))}</span></li>`,
    );
    list = `<ul class="changed" tabindex="0" aria-label="Lessons ${escape(name)} changed">${rows.join(
      "",
    )}</ul><p>Each lesson goes back to how it was before these changes. If you or another agent changed the same tags or text since, that goes back too. Lessons it added move to Deleted.</p>`;
  } else if (changed) list = "<p>It changed nothing in that time.</p>";
  const yes = changed?.length
    ? `<button type="button" class="go" data-agent="undo-yes" data-key="undo-yes"${off}>${
        busy ? "Undoing…" : `Undo in ${lessons(changed.length)}`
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
  )}</strong><span class="how">Off since ${day(label.turnedOffAt)}, ${lessons(
    label.lessonsChanged,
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
        label.lessonsChanged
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
