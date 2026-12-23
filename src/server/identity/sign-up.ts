// What a new account needs: a name, and an id that the server alone decides.
import { base64Url, sha256Hex } from "./encoding.ts";

export const MAX_ACCOUNT_NAME = 40;
/** New accounts on the whole site in one day, so that a script cannot fill the database. */
export const MAX_NEW_ACCOUNTS = 20;
/** And from one network, so that nobody takes every place of the day. */
export const MAX_NEW_ACCOUNTS_PER_NETWORK = 3;
export const SIGN_UP_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Characters that show as nothing, or that turn the text around them. */
const HIDDEN =
  /[\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u;

/** The name as it is stored, or null when it cannot be one. Two learners can have the same name. */
export function readAccountName(typed: unknown): string | null {
  if (typeof typed !== "string" || typed.length > 200) return null;
  const name = typed.normalize("NFC").trim().replaceAll(/ +/g, " ");
  return name && [...name].length <= MAX_ACCOUNT_NAME && !HIDDEN.test(name)
    ? name
    : null;
}

/** What counts as one place on the internet: an IPv4 address, or the first half of an IPv6 one, which one connection has to itself. */
export function networkOf(address: string): string {
  const plain = address.trim().toLowerCase().split("%")[0];
  const mapped = plain.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  if (!plain.includes(":")) return plain;
  const [before, after] = plain.split("::");
  const head = before ? before.split(":") : [];
  const tail = after ? after.split(":") : [];
  const gap =
    after === undefined ? 0 : Math.max(0, 8 - head.length - tail.length);
  return [...head, ...Array<string>(gap).fill("0"), ...tail]
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":");
}

/** The network as it is kept for a day: hashed with a key, so the table does not say who signed up. */
export async function networkHash(
  key: Uint8Array,
  address: string,
): Promise<string> {
  return await sha256Hex(
    `learn/v1/sign-up-network:${base64Url(key)}:${networkOf(address)}`,
  );
}

/**
 * The id of the account a sign-up makes. It follows from the challenge, which works once, so nothing
 * has to be kept between the two calls and the browser cannot choose an id.
 */
export async function accountIdFor(challenge: string): Promise<string> {
  const hex = await sha256Hex(`learn/v1/new-account:${challenge}`);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}
