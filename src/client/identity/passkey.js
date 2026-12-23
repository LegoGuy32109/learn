// @ts-check
// Passkey registration and sign-in in the browser, with no client dependency.
// The server issues the options and verifies the credential; this module only
// runs the WebAuthn ceremony between the two calls and reports a plain outcome.
import { apiFetch } from "../api.js";
import { isRecord } from "../../shared/json.js";

/**
 * `recoveryCode` comes after a sign-up, and after a recovery: the code that replaces the used one.
 * @typedef {{ ok: true, displayName: string, recoveryCode?: string } | { ok: false, message: string }} Outcome
 */

/** @returns {boolean} */
export function isPasskeySupported() {
  return (
    typeof PublicKeyCredential !== "undefined" &&
    typeof navigator.credentials?.create === "function" &&
    typeof navigator.credentials?.get === "function"
  );
}

/** @param {string} value @returns {ArrayBuffer} */
function base64UrlToBuffer(value) {
  const padded = value + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0)).buffer;
}

/** @param {ArrayBuffer | Uint8Array} value @returns {string} */
function bufferToBase64Url(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/**
 * Prefer the native JSON parser; older browsers get a manual decode.
 * @param {PublicKeyCredentialCreationOptionsJSON} optionsJson
 * @returns {PublicKeyCredentialCreationOptions}
 */
function parseCreationOptions(optionsJson) {
  if (typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function") {
    return PublicKeyCredential.parseCreationOptionsFromJSON(optionsJson);
  }
  return /** @type {PublicKeyCredentialCreationOptions} */ (
    /** @type {unknown} */ ({
      ...optionsJson,
      challenge: base64UrlToBuffer(optionsJson.challenge),
      user: { ...optionsJson.user, id: base64UrlToBuffer(optionsJson.user.id) },
      excludeCredentials: (optionsJson.excludeCredentials ?? []).map(
        (credential) => ({
          id: base64UrlToBuffer(credential.id),
          type: "public-key",
          transports: credential.transports,
        }),
      ),
    })
  );
}

/**
 * @param {PublicKeyCredentialRequestOptionsJSON} optionsJson
 * @returns {PublicKeyCredentialRequestOptions}
 */
function parseRequestOptions(optionsJson) {
  if (typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function") {
    return PublicKeyCredential.parseRequestOptionsFromJSON(optionsJson);
  }
  return /** @type {PublicKeyCredentialRequestOptions} */ (
    /** @type {unknown} */ ({
      ...optionsJson,
      challenge: base64UrlToBuffer(optionsJson.challenge),
      allowCredentials: (optionsJson.allowCredentials ?? []).map(
        (credential) => ({
          id: base64UrlToBuffer(credential.id),
          type: "public-key",
          transports: credential.transports,
        }),
      ),
    })
  );
}

/**
 * Serialize a credential the way the server expects. Prefers the native `toJSON`.
 * @param {PublicKeyCredential} credential
 * @returns {unknown}
 */
function encodeCredential(credential) {
  const native = /** @type {{ toJSON?: () => unknown }} */ (
    /** @type {unknown} */ (credential)
  );
  if (typeof native.toJSON === "function") return native.toJSON();
  // A registration carries an attestation response and a sign-in an assertion response; the
  // fields below are read only when present.
  const response =
    /** @type {AuthenticatorResponse & Partial<AuthenticatorAttestationResponse> & Partial<AuthenticatorAssertionResponse>} */ (
      credential.response
    );
  /** @type {Record<string, unknown>} */
  const encoded = {
    clientDataJSON: bufferToBase64Url(response.clientDataJSON),
  };
  if (response.attestationObject) {
    encoded.attestationObject = bufferToBase64Url(response.attestationObject);
  }
  if (response.authenticatorData) {
    encoded.authenticatorData = bufferToBase64Url(response.authenticatorData);
  }
  if (response.signature) {
    encoded.signature = bufferToBase64Url(response.signature);
  }
  if (response.userHandle) {
    encoded.userHandle = bufferToBase64Url(response.userHandle);
  }
  if (typeof response.getTransports === "function") {
    encoded.transports = response.getTransports();
  }
  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: "public-key",
    clientExtensionResults: {},
    response: encoded,
  };
}

/**
 * @param {unknown} error
 * @param {string} verb
 * @returns {string}
 */
function friendlyError(error, verb) {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError") return `Passkey ${verb} was cancelled.`;
  if (name === "AbortError") return `Passkey ${verb} timed out. Try again.`;
  if (name === "InvalidStateError") {
    return "This device already has a passkey for your account. Sign in with it.";
  }
  return `Could not ${verb} the passkey. Try again.`;
}

/**
 * A server reply: the body the endpoint documents on success, or a problem with an optional detail.
 * @template T
 * @typedef {{ ok: true, status: number, body: T } | { ok: false, status: number, body: { detail?: unknown } }} Posted
 */

/**
 * POST JSON. The caller names the success body its endpoint documents.
 * @param {string} path
 * @param {unknown} payload
 * @returns {Promise<Posted<unknown>>}
 */
async function post(path, payload) {
  const response = await apiFetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => null);
  return response.ok
    ? { ok: true, status: response.status, body }
    : { ok: false, status: response.status, body: isRecord(body) ? body : {} };
}

/** @param {{ body: { detail?: unknown } }} failed @param {string} fallback */
function problemMessage(failed, fallback) {
  return typeof failed.body?.detail === "string"
    ? failed.body.detail
    : fallback;
}

/**
 * Register a passkey for the account named by a one-time invite, and sign in.
 * @param {string} invite
 * @returns {Promise<Outcome>}
 */
export function registerWithInvite(invite) {
  return create(
    "/api/v1/passkeys/registration-options",
    "/api/v1/passkeys/registrations",
    { invite },
  );
}

/**
 * Make an account with a passkey on this device, and sign in to it.
 * @param {string} displayName
 * @returns {Promise<Outcome>}
 */
export function signUp(displayName) {
  return create("/api/v1/accounts/options", "/api/v1/accounts", {
    displayName,
  });
}

/**
 * Ask the browser for a new passkey, between the call that starts it and the one that stores it.
 * @param {string} start
 * @param {string} finish
 * @param {Record<string, string>} whose  What both calls name: an invite, or a new account
 * @returns {Promise<Outcome>}
 */
async function create(start, finish, whose) {
  if (!isPasskeySupported()) {
    return {
      ok: false,
      message: "Passkeys are not supported in this browser.",
    };
  }
  const options =
    /** @type {Posted<{ options: PublicKeyCredentialCreationOptionsJSON }>} */ (
      await post(start, whose)
    );
  if (!options.ok) {
    return {
      ok: false,
      message: problemMessage(options, "Could not start passkey registration."),
    };
  }
  let credential;
  try {
    credential = await navigator.credentials.create({
      publicKey: parseCreationOptions(options.body.options),
    });
  } catch (error) {
    return { ok: false, message: friendlyError(error, "registration") };
  }
  if (!(credential instanceof PublicKeyCredential)) {
    return { ok: false, message: "Could not register the passkey. Try again." };
  }
  const verified =
    /** @type {Posted<{ displayName: string, recoveryCode?: string }>} */ (
      await post(finish, {
        ...whose,
        credential: encodeCredential(credential),
      })
    );
  if (!verified.ok) {
    return {
      ok: false,
      message: problemMessage(verified, "Could not verify the new passkey."),
    };
  }
  const { displayName, recoveryCode } = verified.body;
  return { ok: true, displayName: String(displayName), recoveryCode };
}

/**
 * Sign in with a passkey already registered on this device.
 * @returns {Promise<Outcome>}
 */
export async function signInWithPasskey() {
  if (!isPasskeySupported()) {
    return {
      ok: false,
      message: "Passkeys are not supported in this browser.",
    };
  }
  const options =
    /** @type {Posted<{ options: PublicKeyCredentialRequestOptionsJSON }>} */ (
      await post("/api/v1/passkeys/authentication-options", {})
    );
  if (!options.ok) {
    return {
      ok: false,
      message: problemMessage(options, "Could not start passkey sign-in."),
    };
  }
  let credential;
  try {
    credential = await navigator.credentials.get({
      publicKey: parseRequestOptions(options.body.options),
    });
  } catch (error) {
    return { ok: false, message: friendlyError(error, "sign-in") };
  }
  if (!(credential instanceof PublicKeyCredential)) {
    return {
      ok: false,
      message: "Could not sign in with the passkey. Try again.",
    };
  }
  const verified = /** @type {Posted<{ displayName: string }>} */ (
    await post("/api/v1/passkeys/authentications", {
      credential: encodeCredential(credential),
    })
  );
  if (!verified.ok) {
    return {
      ok: false,
      message: problemMessage(verified, "Could not verify the passkey."),
    };
  }
  return { ok: true, displayName: String(verified.body.displayName) };
}

/**
 * End the browser session. The passkey stays on the device.
 * @returns {Promise<boolean>}
 */
export async function signOut() {
  const response = await apiFetch("/api/v1/session", { method: "DELETE" });
  await response.body?.cancel();
  return response.ok;
}
