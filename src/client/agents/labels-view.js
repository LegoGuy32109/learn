// @ts-check
// How the labels read in Settings. Every name is the learner's own text, so it is always escaped.
import { MAX_LABEL_NAME } from "../../shared/agents/label.js";
import { CHEVRON, escape, icon } from "../ui/controls.js";

/** @typedef {import("./labels.js").AgentLabel} AgentLabel */

/**
 * @typedef {{
 *   labels: AgentLabel[] | null,
 *   max: number,
 *   open: string | null,
 *   confirm: "replace" | "off" | null,
 *   copied: string | null,
 *   made: string | null,
 *   problem: string | null,
 *   busy: boolean,
 * }} LabelsState
 */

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
  const lessons = label.lessonsChanged === 1 ? "lesson" : "lessons";
  return `${used}, ${label.lessonsChanged} ${lessons} changed`;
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
    : `<div class="choices"><button type="button" class="go quiet" data-agent="replace" data-key="replace"${off}>Replace</button><button type="button" class="go quiet" data-agent="off" data-key="off"${off}>Turn off</button></div>`;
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
  const form =
    state.labels.length < state.max
      ? `<form><input id="label-name" type="text" maxlength="${MAX_LABEL_NAME}" enterkeyhint="done" autocomplete="off" placeholder="Such as ChatGPT" aria-label="Name for a new label" data-key="name"><button class="go" data-key="make"${
          state.busy ? " disabled" : ""
        }>Make label</button></form>`
      : `<p>You have ${state.max} labels, the most an account can have. Turn one off to make another.</p>`;
  return `${list}${problem}${form}`;
}
