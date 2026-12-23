// @ts-check
// Closed-site page: a device that already has a passkey signs in, and a learner who lost every device
// uses the recovery code to add a passkey here. Then the shelf opens.
import {
  registerWithInvite,
  signInWithPasskey,
} from "../../src/client/identity/passkey.js";
import { recover } from "../../src/client/identity/devices.js";

/** @param {string} selector @returns {HTMLElement} */
const part = (selector) =>
  /** @type {HTMLElement} */ (document.querySelector(selector));
const button = /** @type {HTMLButtonElement} */ (part("#sign-in"));
const status = part("#sign-in-status");
const form = /** @type {HTMLFormElement} */ (part("#recover-form"));
const register = part("#recover-register");
const add = /** @type {HTMLButtonElement} */ (register.querySelector("button"));
/** What the right code was traded for. A cancelled passkey can be tried again with it. */
let invite = "";

if (location.hash === "#account-deleted") {
  status.textContent =
    "Your account is deleted. You can delete its passkey from your device too.";
  history.replaceState(null, "", "/");
}

button.addEventListener("click", async () => {
  button.disabled = true;
  status.textContent = "Waiting for your passkey…";
  const outcome = await signInWithPasskey();
  if (!outcome.ok) {
    status.textContent = outcome.message;
    button.disabled = false;
    return;
  }
  status.textContent = `Signed in as ${outcome.displayName}. Opening your shelf…`;
  location.replace(location.href);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = /** @type {HTMLInputElement} */ (part("#recovery-code"));
  const submit = /** @type {HTMLButtonElement} */ (
    form.querySelector("button")
  );
  if (!input.value.trim()) return input.focus();
  submit.disabled = true;
  status.textContent = "Checking the code…";
  const outcome = await recover(input.value);
  submit.disabled = false;
  if (!outcome.ok) {
    status.textContent = outcome.message;
    return input.focus();
  }
  status.textContent = "";
  invite = outcome.value.invite;
  // The browser asks for a passkey only right after a press, so this is a step of its own.
  form.hidden = true;
  register.hidden = false;
  add.focus();
});

add.addEventListener("click", async () => {
  add.disabled = true;
  status.textContent = "Waiting for your passkey…";
  const outcome = await registerWithInvite(invite);
  add.disabled = false;
  if (!outcome.ok) {
    status.textContent = outcome.message;
    return;
  }
  status.textContent = "";
  for (const done of [part("#recover"), part(".actions"), part(".notice")]) {
    done.hidden = true;
  }
  part("#new-code").textContent = outcome.recoveryCode ?? "";
  part("#recover-done").hidden = false;
  part("#copy-code").focus();
});

part("#copy-code").addEventListener("click", async () => {
  const code = part("#new-code");
  try {
    await navigator.clipboard.writeText(code.textContent ?? "");
    part("#copy-code").textContent = "Copied";
  } catch {
    getSelection()?.selectAllChildren(code);
  }
});

part("#open-shelf").addEventListener("click", () => {
  location.replace("/");
});
