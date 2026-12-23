// @ts-check
// The end of an account: the question Settings asks, and the call that follows the answer.
import { field } from "../../shared/json.js";
import { apiFetch } from "../api.js";
import { escape } from "../ui/controls.js";

/** What the learner types, so a slip of the finger deletes nothing. */
export const CONFIRM_WORD = "delete";

/** @param {string} typed */
export function confirms(typed) {
  return typed.trim().toLowerCase() === CONFIRM_WORD;
}

/** @typedef {{ asking: boolean, typed: string, busy: boolean, problem: string | null }} DeleteState */

/** @param {DeleteState} state */
export function deleteAccountView({ asking, typed, busy, problem }) {
  if (!asking) {
    return '<div class="choices"><button type="button" class="go quiet" data-end="ask" data-key="ask">Delete my account</button></div>';
  }
  const off = busy || !confirms(typed) ? " disabled" : "";
  const said = problem
    ? `<p class="notice bad" role="alert">${escape(problem)}</p>`
    : "";
  return `<h3>Delete my account</h3><p class="ask">All your lessons go for good, with your progress, comments, agent labels and devices. Nobody can bring them back.</p><p>This device is cleared too. Another device keeps the lessons it saved until you clear its browser data.</p>${said}<form><label for="end-word">Type <strong>${CONFIRM_WORD}</strong> to confirm</label><input id="end-word" data-key="word" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="20" value="${escape(typed)}"><div class="choices"><button type="submit" class="go" data-key="yes"${off}>${busy ? "Deleting…" : "Delete for good"}</button><button type="button" class="go quiet" data-end="no" data-key="no"${busy ? " disabled" : ""}>Cancel</button></div></form>`;
}

/**
 * Delete the signed-in account. Null when it is gone, otherwise why it is not.
 * @param {import("../api.js").Fetch} [send]
 * @returns {Promise<string | null>}
 */
export async function deleteAccount(send = apiFetch) {
  let response;
  try {
    response = await send("/api/v1/account", { method: "DELETE" });
  } catch {
    return "No connection. Nothing was deleted. Try again.";
  }
  if (response.ok) return null;
  const detail = field(await response.json().catch(() => null), "detail");
  return typeof detail === "string"
    ? detail
    : "That did not work. Your account may still be there. Try again.";
}
