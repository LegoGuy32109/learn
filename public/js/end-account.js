// @ts-check
/** @typedef {import("./app.js").Nav} Nav */
// Delete my account, in Settings: it asks, waits for a typed word, and then clears this device.
import {
  confirms,
  deleteAccount,
  deleteAccountView,
} from "../../src/client/identity/account.js";

/** @returns {import("../../src/client/identity/account.js").DeleteState} */
const fresh = () => ({
  asking: false,
  typed: "",
  busy: false,
  problem: null,
});

/** Settings draws itself again when the theme changes. The question stays open. */
let state = fresh();

/** @param {HTMLElement} root @param {Nav} nav */
export function mountEndAccount(root, nav) {
  const box = /** @type {HTMLElement} */ (root.querySelector("#end-account"));

  /** @param {string} [focus]  The `data-key` of what gets the focus */
  function draw(focus) {
    box.innerHTML = deleteAccountView(state);
    if (!focus) return;
    const next = box.querySelector(`[data-key="${focus}"]`);
    if (next instanceof HTMLElement) next.focus();
  }

  box.addEventListener("input", (event) => {
    state.typed = /** @type {HTMLInputElement} */ (event.target).value;
    const yes = box.querySelector('[data-key="yes"]');
    if (yes instanceof HTMLButtonElement) yes.disabled = !confirms(state.typed);
  });
  box.addEventListener("click", (event) => {
    const button = /** @type {Element} */ (event.target).closest("[data-end]");
    if (!(button instanceof HTMLElement)) return;
    state = { ...fresh(), asking: button.dataset.end === "ask" };
    draw(state.asking ? "word" : "ask");
  });
  box.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.busy || !confirms(state.typed)) return;
    state.busy = true;
    state.problem = null;
    draw();
    state.problem = await deleteAccount();
    if (state.problem === null) return nav.clearDevice();
    state.busy = false;
    draw("yes");
  });
  draw();
}

/** The next person to sign in is not asked. */
export function forgetEndAccount() {
  state = fresh();
}
