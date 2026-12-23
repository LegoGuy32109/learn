// @ts-check
// The ways into the account, as Settings manages them. A link and a recovery code are shown once and
// kept nowhere: not on this device, and not in a log.
import { apiFetch } from "../api.js";
import { ask } from "../ask.js";

/** @typedef {import("../../shared/api/v1.d.ts").DevicesReply} Devices */
/** @typedef {import("../../shared/api/v1.d.ts").InviteReply} Invite */
/** @typedef {import("../../shared/api/v1.d.ts").RecoveryCodeReply} RecoveryCode */
/** @typedef {import("../../shared/api/v1.d.ts").RecoveryReply} Recovery */
/** @typedef {import("../api.js").Fetch} Fetch */

/**
 * @template T
 * @typedef {import("../ask.js").Outcome<T>} Outcome
 */

/** @param {Fetch} [send] @returns {Promise<Outcome<Devices>>} */
export function listDevices(send = apiFetch) {
  return ask(send, "GET", "/api/v1/passkeys");
}

/** @param {string} id @param {Fetch} [send] @returns {Promise<Outcome<void>>} */
export function removeDevice(id, send = apiFetch) {
  return ask(send, "DELETE", `/api/v1/passkeys/${encodeURIComponent(id)}`);
}

/** A link that adds one device, for ten minutes. @param {Fetch} [send] @returns {Promise<Outcome<Invite>>} */
export function inviteDevice(send = apiFetch) {
  return ask(send, "POST", "/api/v1/sign-in-invites");
}

/** A new recovery code; the old one stops. @param {Fetch} [send] @returns {Promise<Outcome<RecoveryCode>>} */
export function makeRecoveryCode(send = apiFetch) {
  return ask(send, "POST", "/api/v1/recovery-code");
}

/** Trade a recovery code for an invite. @param {string} code @param {Fetch} [send] @returns {Promise<Outcome<Recovery>>} */
export function recover(code, send = apiFetch) {
  return ask(send, "POST", "/api/v1/recoveries", { code });
}
