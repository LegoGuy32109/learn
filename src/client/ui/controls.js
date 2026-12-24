// @ts-check
// Small HTML fragments shared by every browser surface.

/** @param {string} path */
export function icon(path) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

/** Escape text for an HTML text node or attribute value. @param {string} text */
export function escape(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export const CHEVRON = "M9 6l6 6l-6 6";
export const BACK = "M15 6l-6 6l6 6";
/** A quotation mark. */
export const QUOTE =
  "M10 11h-4a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1h3a1 1 0 0 1 1 1v6c0 2.667 -1.333 4.333 -4 5 M19 11h-4a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1h3a1 1 0 0 1 1 1v6c0 2.667 -1.333 4.333 -4 5";
export const PLAY = "M7 4v16l13 -8z";
export const STOP = "M6 6h12v12h-12z";
export const CHECK = "M5 12l5 5l10 -10";
export const SEARCH = "M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0 M21 21l-6 -6";
export const CLOSE = "M18 6l-12 12 M6 6l12 12";

/**
 * @param {string} label
 * @param {string} actionName
 * @param {boolean} [quiet]
 */
export function actionButton(label, actionName, quiet = false) {
  const className = quiet ? "go quiet" : "go";
  return `<button class="${className}" data-action="${actionName}">${label}</button>`;
}

/**
 * @param {string} actionName
 * @param {string} label
 */
export function backButton(actionName, label) {
  return `<button class="back" data-action="${actionName}" aria-label="${label}">${icon(
    BACK,
  )}</button>`;
}

const STATE_NAMES = {
  not_started: "Not started",
  in_progress: "In progress",
  seen: "Seen",
  learned: "Learned",
};

/** @param {{ state: import("../../shared/learning/progress.js").Progress["state"] }} progress */
export function stateName(progress) {
  return /** @type {Record<string, string>} */ (STATE_NAMES)[progress.state];
}

/**
 * Wire every `data-action`, `data-submit` and `data-answer` element inside `root`. A form with
 * `data-submit` runs that action once per submission, whether the learner presses Enter in its
 * field or taps its submit button.
 * @param {HTMLElement} root
 * @param {(action: string) => unknown} onAction
 * @param {(answer: string) => unknown} onAnswer
 */
export function bind(root, onAction, onAnswer) {
  for (const element of root.querySelectorAll("[data-action]")) {
    const button = /** @type {HTMLElement} */ (element);
    button.addEventListener("click", () =>
      onAction(button.dataset.action ?? ""),
    );
  }
  for (const element of root.querySelectorAll("form[data-submit]")) {
    const form = /** @type {HTMLFormElement} */ (element);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      onAction(form.dataset.submit ?? "");
    });
  }
  for (const element of root.querySelectorAll("[data-answer]")) {
    const button = /** @type {HTMLElement} */ (element);
    button.addEventListener("click", () =>
      onAnswer(button.dataset.answer ?? ""),
    );
  }
}
