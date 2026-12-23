// @ts-check
/** @typedef {import("./app.js").Nav} Nav */
// Who is signed in, and the one action that changes it. Settings shows this panel to everyone; the
// shelf shows it to a guest, whose next step is to sign in.
import {
  signInWithPasskey,
  signOut,
} from "../../src/client/identity/passkey.js";
import { comments } from "./comments.js";
import { escape } from "../../src/client/ui/controls.js";

/**
 * @param {Nav["account"]} account
 */
export function accountPanel(account) {
  const who = account.signedIn
    ? `Signed in as ${escape(account.displayName ?? "")}`
    : "Guest";
  const action = account.signedIn
    ? '<button class="go quiet" data-action="sign-out">Sign out</button>'
    : '<button class="go" data-action="sign-in">Sign in with a passkey</button>';
  return `<div class="account"><p id="account-status">${who}</p>${accountMessage(
    account,
  )}${action}</div>`;
}

/** @param {Nav["account"]} account */
export function accountMessage(account) {
  return account.message
    ? `<p id="account-message" aria-live="polite">${escape(
        account.message,
      )}</p>`
    : "";
}

/**
 * Run an account action. Returns false for any other action, so a surface can pass every action here.
 * @param {string} action
 * @param {Nav} nav
 * @returns {Promise<boolean>}
 */
export async function handleAccount(action, nav) {
  if (action === "sign-in") {
    const outcome = await signInWithPasskey();
    if (!outcome.ok) {
      nav.account = { ...nav.account, message: outcome.message };
      await nav.refresh();
      return true;
    }
    nav.account = { signedIn: true, displayName: outcome.displayName };
    await nav.reloadShelf();
    const wanted = location.pathname.match(/^\/learn\/([^/]+)/);
    if (wanted) await nav.open(decodeURIComponent(wanted[1]));
    return true;
  }
  if (action === "sign-out") {
    if (!(await comments.leave())) {
      nav.account = {
        ...nav.account,
        message:
          "Could not sign out. Your newest comments are not sent yet. Try again when you are online.",
      };
      await nav.refresh();
      return true;
    }
    // A fresh load after signing out, so a closed site shows its private page instead of the shelf.
    if (await signOut()) {
      await nav.forgetShelf();
      location.replace("/");
      return true;
    }
    nav.account = { ...nav.account, message: "Could not sign out. Try again." };
    await nav.refresh();
    return true;
  }
  return false;
}
