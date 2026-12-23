// @ts-check
/** @typedef {import("./app.js").Nav} Nav */
// The tag sheet: every tag on the shelf, ticked where the chosen lessons carry it, and a field for a
// new one. A tap takes effect at once. It is a dialog of its own, so the surface under it can redraw.
import { CHECK, CLOSE, escape, icon } from "../../src/client/ui/controls.js";
import { tagCounts } from "../../src/client/library/shelf-view.js";
import { MAX_TAG_LENGTH, normalizeTag } from "../../src/shared/lessons/tags.js";

const PART = "M6 12h12";

/** One tag as it reads on a lesson. @param {string} tag */
export function tagText(tag) {
  return `#${escape(tag)}`;
}

/**
 * Open the sheet for some lessons.
 * @param {string[]} lessonIds
 * @param {Nav} nav
 */
export function openTags(lessonIds, nav) {
  const chosen = new Set(lessonIds);
  /** Tags seen while the sheet is open: one that was just taken off everywhere can be put back. @type {Set<string>} */
  const known = new Set();
  let busy = false;
  const what =
    lessonIds.length === 1 ? "this lesson" : `${lessonIds.length} lessons`;
  const sheet = document.createElement("dialog");
  sheet.className = "sheet tagsheet";
  sheet.setAttribute("aria-labelledby", "tags-title");
  sheet.innerHTML = `<header><h2 id="tags-title">Tags for ${what}</h2><button class="iconbtn" type="button" value="close" aria-label="Close">${icon(
    CLOSE,
  )}</button></header>
<form><input id="new-tag" type="text" maxlength="${MAX_TAG_LENGTH}" enterkeyhint="done" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="New tag" aria-label="New tag"><button class="go">Add</button></form>
<p id="tags-problem" class="notice bad" role="alert" hidden></p>
<div id="tags-list" role="group" aria-label="Tags"></div>`;
  /** @template {HTMLElement} T @param {string} selector @returns {T} */
  const part = (selector) => /** @type {T} */ (sheet.querySelector(selector));
  const field = /** @type {HTMLInputElement} */ (part("#new-tag"));
  const problem = part("#tags-problem");
  const list = part("#tags-list");

  /** @param {string|null} message */
  function say(message) {
    problem.hidden = !message;
    problem.textContent = message ?? "";
  }

  /** How many of the chosen lessons carry each tag. */
  function carried() {
    return new Map(
      tagCounts(nav.shelf.filter(({ lessonId }) => chosen.has(lessonId))).map(
        ({ tag, lessons }) => [tag, lessons],
      ),
    );
  }

  function draw() {
    for (const { tag } of tagCounts(nav.shelf)) known.add(tag);
    const on = carried();
    const focused = document.activeElement;
    const held =
      focused instanceof HTMLElement && list.contains(focused)
        ? focused.dataset.tag
        : undefined;
    list.innerHTML = known.size
      ? [...known]
          .sort((a, b) => a.localeCompare(b))
          .map((tag) => {
            const count = on.get(tag) ?? 0;
            const checked =
              count === chosen.size ? "true" : count ? "mixed" : "false";
            const mark =
              checked === "false"
                ? ""
                : icon(count === chosen.size ? CHECK : PART);
            const some =
              checked === "mixed"
                ? `<span class="how">${count} of ${chosen.size}</span>`
                : "";
            return `<button type="button" class="tagrow" role="checkbox" aria-checked="${checked}" data-tag="${escape(
              tag,
            )}"><span class="tick" aria-hidden="true">${mark}</span><span>${tagText(
              tag,
            )}</span>${some}</button>`;
          })
          .join("")
      : '<p class="none">No tags yet. Type the first one above.</p>';
    if (held !== undefined) {
      const again = [...list.querySelectorAll("[data-tag]")].find(
        (row) => /** @type {HTMLElement} */ (row).dataset.tag === held,
      );
      if (again instanceof HTMLElement) again.focus();
    }
  }

  /** @param {{ add?: string[], remove?: string[] }} change @returns {Promise<boolean>} */
  async function apply(change) {
    if (busy) return false;
    busy = true;
    const failure = await nav.tag(lessonIds, change);
    busy = false;
    say(failure && `Could not change the tags. ${failure}`);
    draw();
    return !failure;
  }

  sheet.addEventListener("click", (event) => {
    const target = /** @type {Element} */ (event.target);
    // The sheet has no padding of its own at its edge, so a click on the dialog itself is outside it.
    if (target === sheet || target.closest('[value="close"]')) {
      return sheet.close();
    }
    const row = target.closest("[data-tag]");
    if (!(row instanceof HTMLElement) || !row.dataset.tag) return;
    const tag = [row.dataset.tag];
    apply(
      row.getAttribute("aria-checked") === "true"
        ? { remove: tag }
        : { add: tag },
    );
  });
  part("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!field.value.trim()) return;
    const tag = normalizeTag(field.value);
    if (!tag) {
      return say(
        "A tag starts with a letter or a digit and holds only letters, digits and . + # _ -",
      );
    }
    if (await apply({ add: [tag] })) field.value = "";
  });
  sheet.addEventListener("close", () => {
    sheet.remove();
    const opener = document.querySelector('[data-action="tags"]');
    if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
  });
  draw();
  document.body.append(sheet);
  sheet.showModal();
}
