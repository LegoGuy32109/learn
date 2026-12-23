// @ts-check
// The learner's agent labels, as Settings manages them. Nothing here is kept on the device: a label
// that was turned off somewhere else must not look as if it still works.
import { field } from "../../shared/json.js";
import { apiFetch } from "../api.js";

/** @typedef {import("../../shared/api/v1.d.ts").AgentLabelReply} AgentLabel */
/** @typedef {import("../../shared/api/v1.d.ts").AgentLabelsReply} AgentLabels */
/** @typedef {typeof apiFetch} ApiFetch */

const PATH = "/api/v1/agent-labels";

/**
 * Every call answers with its value or with one sentence for the learner.
 * @template T
 * @typedef {{ ok: true, value: T } | { ok: false, message: string }} Outcome
 */

/**
 * @template T
 * @param {ApiFetch} send
 * @param {string} path
 * @param {RequestInit} [init]
 * @returns {Promise<Outcome<T>>}
 */
async function call(send, path, init) {
  let response;
  try {
    response = await send(path, init);
  } catch {
    return { ok: false, message: "No connection. Labels need one." };
  }
  if (response.status === 204) {
    return { ok: true, value: /** @type {T} */ (undefined) };
  }
  const body = await response.json().catch(() => null);
  if (response.ok) return { ok: true, value: /** @type {T} */ (body) };
  const detail = field(body, "detail");
  return {
    ok: false,
    message:
      typeof detail === "string" ? detail : "That did not work. Try again.",
  };
}

/** @param {ApiFetch} [send] @returns {Promise<Outcome<AgentLabels>>} */
export function listLabels(send = apiFetch) {
  return call(send, PATH);
}

/** @param {string} name @param {ApiFetch} [send] @returns {Promise<Outcome<AgentLabel>>} */
export function createLabel(name, send = apiFetch) {
  return call(send, PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

/** A new phrase under the same name; the old one stops working. @param {string} id @param {ApiFetch} [send] @returns {Promise<Outcome<AgentLabel>>} */
export function replaceLabel(id, send = apiFetch) {
  return call(send, `${PATH}/${encodeURIComponent(id)}`, { method: "PUT" });
}

/** @param {string} id @param {ApiFetch} [send] @returns {Promise<Outcome<void>>} */
export function turnOffLabel(id, send = apiFetch) {
  return call(send, `${PATH}/${encodeURIComponent(id)}`, { method: "DELETE" });
}
