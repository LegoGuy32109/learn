// @ts-check
// The first page, for a visitor who is not signed in: make an account, sign in with the passkey of one,
// or use the recovery code to add a passkey here. Then the shelf opens.
import { createLabel } from "../../src/client/agents/labels.js";
import {
  registerWithInvite,
  signInWithPasskey,
  signUp,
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
/** What has to be done before the shelf opens. @type {Promise<unknown>} */
let ready = Promise.resolve();

/** Signed in, with a recovery code to save. Nothing else is left to do here. @param {string} [code] */
function showCode(code) {
  status.textContent = "";
  for (const done of [part("#welcome"), part("#recover"), part(".actions")]) {
    done.hidden = true;
  }
  part("#new-code").textContent = code ?? "";
  part("#recover-done").hidden = false;
  part("#copy-code").focus();
}

const account = /** @type {HTMLFormElement} */ (part("#sign-up"));
account.addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = /** @type {HTMLInputElement} */ (part("#sign-up-name"));
  const submit = /** @type {HTMLButtonElement} */ (
    account.querySelector("button")
  );
  if (submit.disabled) return;
  if (!input.value.trim()) {
    status.textContent = "Type your name first. Any name will do.";
    return input.focus();
  }
  submit.disabled = true;
  status.textContent = "Waiting for your passkey…";
  const outcome = await signUp(input.value);
  submit.disabled = false;
  if (!outcome.ok) {
    status.textContent = outcome.message;
    return;
  }
  // The empty shelf shows this label's prompt. Without a label it offers to make one.
  ready = createLabel("My agent");
  part("#code-title").textContent = `Welcome, ${outcome.displayName}`;
  part("#code-why").textContent =
    "Save this recovery code somewhere that is not this device. If you lose your device, only this code brings you back. Without your device and the code, your account is lost. The code is not shown again.";
  showCode(outcome.recoveryCode);
});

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
  showCode(outcome.recoveryCode);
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

part("#open-shelf").addEventListener("click", async () => {
  await ready;
  location.replace("/");
});
