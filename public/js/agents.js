// @ts-check
// The Agents part of Settings: make a label, copy the prompt that carries it, replace it or turn it off.
import {
  createLabel,
  labelChanges,
  listLabels,
  replaceLabel,
  turnOffLabel,
  undoLabel,
} from "../../src/client/agents/labels.js";
import {
  labelsView,
  listed,
  SPANS,
} from "../../src/client/agents/labels-view.js";
import { MAX_LABELS } from "../../src/shared/agents/label.js";

/** @typedef {import("../../src/client/agents/labels-view.js").LabelsState} LabelsState */

export const AGENTS_SECTION = `<section class="setting agents" aria-labelledby="agents-label"><h2 id="agents-label">Agents</h2><p>A label lets your own agent work with your lessons. It can read everything on your shelf, your answers, progress, comments, their replies and the notes about you included. It can answer your comments, keep notes, and add, update, tag, archive and delete lessons. You can restore what it deletes. It can't record progress or sign in as you.</p><div id="agent-labels"></div><p class="sr" id="agents-said" role="status"></p></section>`;

/** @returns {LabelsState} */
function fresh() {
  return {
    labels: null,
    former: [],
    undo: null,
    done: null,
    max: MAX_LABELS,
    open: null,
    confirm: null,
    copied: null,
    made: null,
    problem: null,
    busy: false,
  };
}

/**
 * Settings draws itself again when the theme changes. What was open stays open.
 * @type {LabelsState}
 */
let state = fresh();

/** Copy text, or select it in the page where the browser refuses. @param {string} text @returns {Promise<boolean>} */
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Show the labels inside a drawn Settings page and keep them working until it is drawn again.
 * @param {HTMLElement} root
 * @param {() => Promise<void>} reloadShelf  Undoing changes lessons, so the shelf is read again
 */
export function mountAgents(root, reloadShelf) {
  const box = /** @type {HTMLElement} */ (root.querySelector("#agent-labels"));
  const said = /** @type {HTMLElement} */ (root.querySelector("#agents-said"));

  /** Draw again, keeping the focus and a name that is being typed. @param {string} [focus] */
  function draw(focus) {
    const active = document.activeElement;
    const held =
      focus ??
      (active instanceof HTMLElement && box.contains(active)
        ? active.dataset.key
        : undefined);
    const typed = /** @type {HTMLInputElement | null} */ (
      box.querySelector("#label-name")
    )?.value;
    box.innerHTML = labelsView(state);
    const field = /** @type {HTMLInputElement | null} */ (
      box.querySelector("#label-name")
    );
    if (field && typed) field.value = typed;
    if (held === undefined) return;
    const again = [...box.querySelectorAll("[data-key]")].find(
      (element) => /** @type {HTMLElement} */ (element).dataset.key === held,
    );
    if (again instanceof HTMLElement) again.focus({ preventScroll: true });
  }

  async function load() {
    const outcome = await listLabels();
    if (outcome.ok) {
      state.labels = outcome.value.labels;
      state.former = outcome.value.former ?? [];
      state.max = outcome.value.max;
      state.problem = null;
    } else {
      state.problem = outcome.message;
    }
    draw();
  }

  /**
   * One call at a time, with its refusal shown where the learner is looking.
   * @template T
   * @param {() => Promise<import("../../src/client/agents/labels.js").Outcome<T>>} work
   * @returns {Promise<{ value: T } | null>}
   */
  async function run(work) {
    if (state.busy) return null;
    state.busy = true;
    draw();
    const outcome = await work();
    state.busy = false;
    state.problem = outcome.ok ? null : outcome.message;
    if (outcome.ok) return { value: outcome.value };
    draw();
    return null;
  }

  /** @param {string} id */
  async function copyPrompt(id) {
    const label = state.labels?.find((one) => one.id === id);
    if (!label) return;
    if (await copy(label.prompt)) {
      state.copied = id;
      said.textContent = "Prompt copied.";
      draw();
      setTimeout(() => {
        if (state.copied !== id) return;
        state.copied = null;
        said.textContent = "";
        draw();
      }, 2000);
      return;
    }
    // Some browsers refuse the clipboard. The prompt opens, selected, for the browser's own copy.
    state.open = id;
    state.confirm = null;
    draw();
    const text = box.querySelector(".prompt-text");
    if (text) getSelection()?.selectAllChildren(text);
    said.textContent = "The prompt is selected. Copy it from there.";
  }

  /** Show what a label changed in a stretch of time. @param {string} id @param {import("../../src/client/agents/labels-view.js").Span} span */
  async function showChanges(id, span) {
    const back = SPANS.find((one) => one.id === span)?.ms ?? Infinity;
    const undo = {
      id,
      span,
      since: Math.max(0, Date.now() - back) || 0,
      lessons: null,
      threads: [],
      notes: [],
    };
    state.undo = undo;
    state.confirm = state.problem = state.done = null;
    draw("since");
    const outcome = await labelChanges(id, undo.since);
    // The learner may have picked another stretch, or closed it, while this was on its way.
    if (state.undo !== undo) return;
    if (outcome.ok) state.undo = { ...undo, ...outcome.value };
    else {
      state.undo = null;
      state.problem = outcome.message;
    }
    draw();
  }

  async function undoShown() {
    const undo = state.undo;
    if (!undo) return;
    const outcome = await run(() => undoLabel(undo.id, undo.since));
    if (!outcome) return;
    const { undone, failed } = outcome.value;
    const kinds = [
      ...(undo.lessons?.length ? ["lesson"] : []),
      ...(undo.threads.length ? ["comment"] : []),
      ...(undo.notes.length ? ["note"] : []),
    ];
    const what =
      undone === 1
        ? `1 ${kinds.length > 1 ? "of them" : kinds[0]} is`
        : `${undone} ${listed(kinds.map((kind) => `${kind}s`))} are`;
    state.undo = null;
    state.done = `${what} back to how ${undone === 1 ? "it was" : "they were"}.${
      failed
        ? ` ${failed} could not be changed back, because something else changed or deleted ${failed === 1 ? "it" : "them"}.`
        : ""
    }`;
    said.textContent = state.done;
    // This draws Settings again, with the labels as they are now.
    await reloadShelf();
  }

  async function confirmed() {
    const id = state.open;
    if (!id || !state.labels) return;
    if (state.confirm === "off") {
      if (!(await run(() => turnOffLabel(id)))) return;
      state.labels = state.labels.filter((one) => one.id !== id);
      state.open = state.confirm = null;
      said.textContent = "Label turned off.";
      draw("name");
      // What it changed can still be undone, and is listed under Turned off.
      return load();
    }
    const replaced = await run(() => replaceLabel(id));
    if (!replaced) return;
    const next = replaced.value;
    state.labels = state.labels.map((one) => (one.id === id ? next : one));
    state.open = state.made = next.id;
    state.confirm = null;
    said.textContent = "Label replaced. Copy the new prompt.";
    draw(`copy:${next.id}`);
    await load();
  }

  box.addEventListener("click", (event) => {
    const button = /** @type {Element} */ (event.target).closest(
      "[data-agent]",
    );
    if (!(button instanceof HTMLElement)) return;
    const row = button.closest("[data-label]");
    const id = row instanceof HTMLElement ? (row.dataset.label ?? "") : "";
    switch (button.dataset.agent) {
      case "again":
        state.problem = null;
        draw();
        return load();
      case "copy":
        return copyPrompt(id);
      case "open":
        state.open = state.open === id ? null : id;
        state.confirm = state.undo = state.done = null;
        state.problem = null;
        return draw();
      case "undo":
        return showChanges(id, "all");
      case "undo-no":
        state.undo = null;
        return draw(`undo:${id}`);
      case "undo-yes":
        return undoShown();
      case "replace":
      case "off":
        state.done = null;
        state.confirm = button.dataset.agent;
        return draw("no");
      case "no": {
        const back = state.confirm ?? undefined;
        state.confirm = null;
        state.problem = null;
        return draw(back);
      }
      case "yes":
        return confirmed();
    }
  });
  box.addEventListener("change", (event) => {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement) || !state.undo) return;
    const span = SPANS.find(({ id }) => id === select.value)?.id;
    if (span) showChanges(state.undo.id, span);
  });
  box.addEventListener("submit", async (event) => {
    event.preventDefault();
    const field = /** @type {HTMLInputElement | null} */ (
      box.querySelector("#label-name")
    );
    const name = field?.value.trim();
    if (!name) return field?.focus();
    const created = await run(() => createLabel(name));
    if (!created) return;
    const label = created.value;
    state.labels = [...(state.labels ?? []), label];
    state.open = state.made = label.id;
    state.confirm = null;
    said.textContent = "Label made. Copy its prompt.";
    const typed = /** @type {HTMLInputElement | null} */ (
      box.querySelector("#label-name")
    );
    if (typed) typed.value = "";
    draw(`copy:${label.id}`);
    box
      .querySelector(`[data-label="${CSS.escape(label.id)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });
  draw();
  load();
}

/** A guest, or the next person to sign in, starts with nothing open and nothing remembered. */
export function forgetAgents() {
  state = fresh();
}
