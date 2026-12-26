// @ts-check
// Whose lessons this device shows. Several learners can sign in in one browser, and each account has
// databases of its own, so nobody sees another's lessons and no progress is sent to the wrong account.
// The first account to sign in keeps the databases from before accounts were told apart.
import { field } from "../../shared/json.js";

const KEY = "learn-holder";

/** `now` stays after signing out, because offline the page does not say whose it is. @typedef {{ first: string, now: string }} Holder */

/** @returns {Holder | null} */
function kept() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    const first = field(saved, "first");
    const now = field(saved, "now");
    return typeof first === "string" && typeof now === "string"
      ? { first, now }
      : null;
  } catch {
    return null;
  }
}

/** This page's holder. Another tab that signs in as somebody else does not change it. */
let holder = kept();

/** From here on this page reads and writes what this account keeps on the device. @param {string} accountId */
export function holdFor(accountId) {
  holder = { first: kept()?.first ?? accountId, now: accountId };
  try {
    localStorage.setItem(KEY, JSON.stringify(holder));
  } catch {
    // Without storage the page still keeps to this account until it closes.
  }
}

/** Whether this page's holder is still the last account that signed in here, in this tab or another. */
export function stillHolds() {
  return (kept() ?? holder)?.now === holder?.now;
}

/** The name of a database for whoever holds the device. @param {string} base */
export function databaseName(base) {
  return !holder || holder.now === holder.first
    ? base
    : `${base}:${holder.now}`;
}
