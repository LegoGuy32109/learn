// @ts-check
// The Devices part of Settings: which devices can sign in, a link that adds one, and the recovery code.
import {
  inviteDevice,
  listDevices,
  makeRecoveryCode,
  removeDevice,
} from "../../src/client/identity/devices.js";
import { waysInView } from "../../src/client/identity/devices-view.js";

/** @typedef {import("../../src/client/identity/devices-view.js").WaysInState} WaysInState */

export const DEVICES_SECTION = `<section class="setting agents" aria-labelledby="devices-label"><h2 id="devices-label">Devices</h2><p>Each device signs in with its own passkey.</p><div id="ways-in"></div><p class="sr" id="devices-said" role="status"></p></section>`;

/** @returns {WaysInState} */
function fresh() {
  return {
    devices: null,
    codeMadeAt: null,
    ask: null,
    link: null,
    code: null,
    copied: false,
    removed: false,
    problem: null,
    busy: false,
  };
}

/** Settings draws itself again when the theme changes. A code that was just made stays on screen. */
let state = fresh();

/** @param {HTMLElement} root */
export function mountDevices(root) {
  const box = /** @type {HTMLElement} */ (root.querySelector("#ways-in"));
  const said = /** @type {HTMLElement} */ (root.querySelector("#devices-said"));

  /** @param {string} [focus]  The `data-key` of what gets the focus; without it the focus stays */
  function draw(focus) {
    const active = document.activeElement;
    const held =
      focus ??
      (active instanceof HTMLElement && box.contains(active)
        ? active.dataset.key
        : undefined);
    box.innerHTML = waysInView(state);
    const again = [...box.querySelectorAll("[data-key]")].find(
      (element) =>
        held !== undefined &&
        /** @type {HTMLElement} */ (element).dataset.key === held,
    );
    if (again instanceof HTMLElement) again.focus({ preventScroll: true });
  }

  async function load() {
    const outcome = await listDevices();
    if (outcome.ok) {
      state.devices = outcome.value.devices;
      state.codeMadeAt = outcome.value.recoveryCodeMadeAt;
      state.problem = null;
    } else if (outcome.status === 401) {
      // The device that was removed is this one.
      location.replace("/");
      return;
    } else state.problem = outcome.message;
    draw();
  }

  /**
   * One call at a time.
   * @template T
   * @param {() => Promise<import("../../src/client/identity/devices.js").Outcome<T>>} work
   * @returns {Promise<{ value: T } | null>}
   */
  async function run(work) {
    if (state.busy) return null;
    state.busy = true;
    state.removed = false;
    draw();
    const outcome = await work();
    state.busy = false;
    state.problem = outcome.ok ? null : outcome.message;
    if (outcome.ok) return { value: outcome.value };
    draw();
    return null;
  }

  async function copy() {
    const text = state.code ?? state.link;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const shown = box.querySelector(".prompt-text");
      if (shown) getSelection()?.selectAllChildren(shown);
      said.textContent = "It is selected. Copy it from there.";
      return;
    }
    state.copied = true;
    said.textContent = "Copied.";
    draw();
  }

  box.addEventListener("click", async (event) => {
    const button = /** @type {Element} */ (event.target).closest("[data-way]");
    if (!(button instanceof HTMLElement)) return;
    const row = button.closest("[data-device]");
    const id = row instanceof HTMLElement ? (row.dataset.device ?? "") : "";
    switch (button.dataset.way) {
      case "again":
        state.problem = null;
        draw();
        return load();
      case "copy":
        return copy();
      case "done": {
        const back = state.code ? "code" : "add";
        state.code = state.link = null;
        state.copied = false;
        said.textContent = "";
        return draw(back);
      }
      case "remove":
        state.ask = { kind: "remove", id };
        return draw("no");
      case "code":
        state.ask = { kind: "code" };
        return draw("no");
      case "no": {
        const back =
          state.ask?.kind === "remove" ? `remove:${state.ask.id}` : "code";
        state.ask = state.problem = null;
        return draw(back);
      }
      case "remove-yes": {
        if (!(await run(() => removeDevice(id)))) return;
        state.ask = state.link = null;
        state.removed = true;
        said.textContent = "Device removed.";
        draw("add");
        return load();
      }
      case "add": {
        const made = await run(() => inviteDevice());
        if (!made) return;
        state.link = made.value.url;
        state.code = null;
        state.copied = false;
        said.textContent = "Link made.";
        return draw("copy");
      }
      case "code-yes": {
        const made = await run(() => makeRecoveryCode());
        if (!made) return;
        state.code = made.value.code;
        state.codeMadeAt = made.value.madeAt;
        state.ask = state.link = null;
        state.copied = false;
        said.textContent = "Recovery code made.";
        return draw("copy");
      }
    }
  });
  draw();
  load();
}

/** The next person to sign in starts with nothing on screen. */
export function forgetDevices() {
  state = fresh();
}
