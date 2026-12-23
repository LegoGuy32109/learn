// @ts-check
// One request to the API that answers with its value or with one sentence for the learner.
import { field } from "../shared/json.js";

/** @typedef {import("./api.js").Fetch} Fetch */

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
export async function ask(send, method, path, body) {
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
