// @ts-check
// The sheet behind "Corrected" on a Card: what the Card said when the learner read it, who corrected
// the lesson last, and when.
import { paragraphs } from "../../src/client/learning/views.js";
import { CLOSE, escape, icon } from "../../src/client/ui/controls.js";
import { renderMarkup } from "../../src/shared/lessons/markup.js";

/** @param {import("../../src/client/learning/session.js").Session} session @param {string} cardId */
export function openCorrected(session, cardId) {
  const card = session
    .readIn(cardId)
    ?.concepts.flatMap(({ cards }) => cards)
    .find(({ id }) => id === cardId);
  if (!card) return;
  const { origin } = session;
  const when = origin
    ? new Date(origin.createdAt).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      })
    : "";
  const last = origin
    ? `<p class="how">Last correction of this lesson${
        origin.agent ? `: ${escape(origin.agent)},` : " on"
      } ${escape(when)}.</p>`
    : "";
  const dialog = document.createElement("dialog");
  dialog.className = "sheet commentsheet correctedsheet";
  dialog.setAttribute("aria-labelledby", "corrected-title");
  dialog.innerHTML = `<form method="dialog"><div class="threadhead"><h2 id="corrected-title" tabindex="-1">When you read it</h2><button class="close" aria-label="Close">${icon(
    CLOSE,
  )}</button></div><div class="was"><h3>${renderMarkup(card.heading)}</h3>${paragraphs(
    card.body,
  )}</div>${last}</form>`;
  dialog.addEventListener("close", () => dialog.remove());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();
}
