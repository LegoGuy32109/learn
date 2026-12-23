// @ts-check
// The question before lessons are deleted for good. There is no undo for it, unlike an archive, so it
// names what goes, and the safe answer has the focus.
import { escape } from "../../src/client/ui/controls.js";

/** The most lessons the question names. The others it counts. */
const NAMED = 6;

/**
 * Ask whether these lessons may go. Escape and a tap outside the sheet mean no.
 * @param {string[]} titles
 * @param {"device"|"account"} [from]  Whether only this device has them, or they go from the whole account
 * @returns {Promise<boolean>}
 */
export function confirmErase(titles, from = "device") {
  const one = titles.length === 1;
  const what = one ? "this lesson" : `${titles.length} lessons`;
  const onlyHere = one
    ? "It isn't on the server, so it can't be archived. The only copy is on this device."
    : "They aren't on the server, so they can't be archived. The only copies are on this device.";
  const why = from === "device" ? `<p>${onlyHere}</p>` : "";
  const progress = from === "device" ? "progress" : "progress and comments";
  const loss = one
    ? `Deleting removes the lesson and your ${progress} in it. This can't be undone.`
    : `Deleting removes the lessons and your ${progress} in them. This can't be undone.`;
  const named = titles.length > NAMED ? titles.slice(0, NAMED - 1) : titles;
  const others = titles.length - named.length;
  const sheet = document.createElement("dialog");
  sheet.className = "sheet erasesheet";
  sheet.setAttribute("role", "alertdialog");
  sheet.setAttribute("aria-labelledby", "erase-title");
  sheet.setAttribute("aria-describedby", "erase-why");
  sheet.innerHTML = `<div class="ask"><h2 id="erase-title">Delete ${what} for good?</h2>
<div id="erase-why"><ul>${named
    .map((title) => `<li>${escape(title)}</li>`)
    .join(
      "",
    )}${others ? `<li>and ${others} more</li>` : ""}</ul>${why}<p>${loss}</p></div>
<div class="answers"><button class="go quiet" type="button" value="keep" autofocus>${
    one ? "Keep it" : "Keep them"
  }</button><button class="go bad" type="button" value="erase">Delete for good</button></div></div>`;
  return new Promise((resolve) => {
    sheet.addEventListener("click", (event) => {
      const target = /** @type {Element} */ (event.target);
      const button = target.closest("button");
      // The sheet has no padding of its own, so a click on the dialog itself is outside it.
      if (button || target === sheet) sheet.close(button?.value ?? "keep");
    });
    sheet.addEventListener("close", () => {
      sheet.remove();
      resolve(sheet.returnValue === "erase");
    });
    document.body.append(sheet);
    sheet.showModal();
  });
}
