// @ts-check
// The ways into the account, as Settings manages them. A link and a recovery code are shown once and
// kept nowhere: not on this device, and not in a log.
import { field } from "../../shared/json.js";
import { apiFetch } from "../api.js";

/** @typedef {import("../../shared/api/v1.d.ts").DevicesReply} Devices */
/** @typedef {import("../../shared/api/v1.d.ts").InviteReply} Invite */
/** @typedef {import("../../shared/api/v1.d.ts").RecoveryCodeReply} RecoveryCode */
/** @typedef {import("../../shared/api/v1.d.ts").RecoveryReply} Recovery */
/** @typedef {import("../api.js").Fetch} Fetch */

/**
 * @template T
 * @typedef {{ ok: true, value: T } | { ok: false, status: number, message: string }} Outcome
 */

/**
 * @template T
 * @param {Fetch} send
 * @param {string} method
 * @param {string} path
 * @param {unknown} [body]
 * @returns {Promise<Outcome<T>>}
 */
async function call(send, method, path, body) {
  let response;
  try {
    response = await send(path, {
      method,
      cache: "no-store",
      ...(body === undefined
        ? {}
        : {
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
  } catch {
    return { ok: false, status: 0, message: "No connection. Try again." };
  }
  if (response.status === 204) {
    return { ok: true, value: /** @type {T} */ (undefined) };
  }
  const reply = await response.json().catch(() => null);
  if (response.ok) return { ok: true, value: /** @type {T} */ (reply) };
  const detail = field(reply, "detail");
  return {
    ok: false,
    status: response.status,
    message:
      typeof detail === "string" ? detail : "That did not work. Try again.",
  };
}

/** @param {Fetch} [send] @returns {Promise<Outcome<Devices>>} */
export function listDevices(send = apiFetch) {
  return call(send, "GET", "/api/v1/passkeys");
}

/** @param {string} id @param {Fetch} [send] @returns {Promise<Outcome<void>>} */
export function removeDevice(id, send = apiFetch) {
  return call(send, "DELETE", `/api/v1/passkeys/${encodeURIComponent(id)}`);
}

/** A link that adds one device, for ten minutes. @param {Fetch} [send] @returns {Promise<Outcome<Invite>>} */
export function inviteDevice(send = apiFetch) {
  return call(send, "POST", "/api/v1/sign-in-invites");
}

/** A new recovery code; the old one stops. @param {Fetch} [send] @returns {Promise<Outcome<RecoveryCode>>} */
export function makeRecoveryCode(send = apiFetch) {
  return call(send, "POST", "/api/v1/recovery-code");
}

/** Trade a recovery code for an invite. @param {string} code @param {Fetch} [send] @returns {Promise<Outcome<Recovery>>} */
export function recover(code, send = apiFetch) {
  return call(send, "POST", "/api/v1/recoveries", { code });
}
