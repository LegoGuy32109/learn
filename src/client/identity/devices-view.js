// @ts-check
// How the ways into the account read in Settings.
import { escape } from "../ui/controls.js";

/** @typedef {import("../../shared/api/v1.d.ts").DeviceReply} Device */

/**
 * @typedef {{
 *   devices: Device[] | null,
 *   codeMadeAt: number | null,
 *   ask: { kind: "remove", id: string } | { kind: "code" } | null,
 *   link: string | null,
 *   code: string | null,
 *   copied: boolean,
 *   removed: boolean,
 *   problem: string | null,
 *   busy: boolean,
 * }} WaysInState
 */

/** @param {number} time */
function day(time) {
  return new Date(time).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/** @param {Device} device */
function nameOf(device) {
  return device.name ?? "A device";
}

/** @param {Device} device */
export function deviceFacts({ current, createdAt, lastUsedAt }) {
  const added = `added ${day(createdAt)}`;
  if (current) return `This device, ${added}`;
  return lastUsedAt === null
    ? `Added ${day(createdAt)}`
    : `Last sign-in ${day(lastUsedAt)}, ${added}`;
}

/** @param {string} text @param {string} label @param {boolean} copied */
function secret(text, label, copied) {
  return `<pre class="prompt-text" tabindex="0" aria-label="${label}">${escape(text)}</pre><div class="choices"><button type="button" class="go" data-way="copy" data-key="copy">${
    copied ? "Copied" : "Copy"
  }</button><button type="button" class="go quiet" data-way="done" data-key="done">Done</button></div>`;
}

/** @param {Device} device @param {WaysInState} state */
function row(device, { ask, busy, devices }) {
  const id = escape(device.id);
  const name = escape(nameOf(device));
  const off = busy ? " disabled" : "";
  const asking = ask?.kind === "remove" && ask.id === device.id;
  const alone = (devices?.length ?? 0) < 2;
  const remove =
    asking || device.current || alone
      ? ""
      : `<button type="button" class="go quiet" data-way="remove" data-key="remove:${id}" aria-label="Remove ${name}">Remove</button>`;
  const question = asking
    ? `<div class="details"><p class="ask">Remove ${name}? It is signed out and its passkey stops working here.${
        devices?.some(({ current }) => current)
          ? ""
          : " It could be the device you are using."
      }</p><div class="choices"><button type="button" class="go" data-way="remove-yes" data-key="yes"${off}>Remove</button><button type="button" class="go quiet" data-way="no" data-key="no"${off}>Cancel</button></div></div>`
    : "";
  return `<li data-device="${id}"><div class="head"><span class="name"><span><strong>${name}</strong><span class="how">${deviceFacts(
    device,
  )}</span></span></span>${remove}</div>${question}</li>`;
}

/** @param {WaysInState} state */
function recovery({ code, codeMadeAt, ask, copied, busy }) {
  const off = busy ? " disabled" : "";
  if (code) {
    return `<p>Save this code somewhere that is not this device, such as a password manager or on paper. It is not shown again.</p>${secret(code, "Recovery code", copied)}`;
  }
  if (ask?.kind === "code") {
    return `<p class="ask">Make a new code? The old one stops working.</p><div class="choices"><button type="button" class="go" data-way="code-yes" data-key="yes"${off}>Make a new code</button><button type="button" class="go quiet" data-way="no" data-key="no"${off}>Cancel</button></div>`;
  }
  return codeMadeAt === null
    ? `<p>You have none. If you lose all your devices, a recovery code is the only way back into your account.</p><div class="choices"><button type="button" class="go" data-way="code-yes" data-key="code"${off}>Make a recovery code</button></div>`
    : `<p>Made ${day(codeMadeAt)}. It adds a passkey if you lose all your devices, and works once.</p><div class="choices"><button type="button" class="go quiet" data-way="code" data-key="code"${off}>Make a new code</button></div>`;
}

/** @param {WaysInState} state */
export function waysInView(state) {
  const problem = state.problem
    ? `<p class="notice bad" role="alert">${escape(state.problem)}</p>`
    : "";
  if (!state.devices) {
    return problem
      ? `${problem}<div class="choices"><button type="button" class="go quiet" data-way="again" data-key="again">Try again</button></div>`
      : '<p class="how">Loading your devices…</p>';
  }
  const off = state.busy ? " disabled" : "";
  const list = state.devices.length
    ? `<ul class="labels">${state.devices.map((device) => row(device, state)).join("")}</ul>`
    : "";
  const removed = state.removed
    ? '<p class="notice">The device is removed. If somebody else has it, make a new recovery code too.</p>'
    : "";
  const add = state.link
    ? `<p>Open this link on the other device in the next ten minutes. It works once, and whoever opens it can sign in as you.</p>${secret(state.link, "Link for a new device", state.copied)}`
    : `<div class="choices"><button type="button" class="go" data-way="add" data-key="add"${off}>Add a device</button></div>`;
  return `${list}${removed}${problem}${add}<h3>Recovery code</h3>${recovery(state)}`;
}
