// The recovery code: the way back in when every device with a passkey is lost.

/** Letters and digits that nobody mistakes for one another on paper: no I, L, O or U. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const GROUPS = 5;
const GROUP = 4;

/** Wrong codes one address can send in an hour. */
export const MAX_WRONG_CODES = 5;
export const WRONG_CODE_WINDOW_MS = 3_600_000;

/** A new code: 20 characters, 100 random bits, in groups that are easy to copy. */
export function newRecoveryCode(): string {
  const characters = Array.from(
    crypto.getRandomValues(new Uint8Array(GROUPS * GROUP)),
    // 256 is a multiple of 32, so every character is as likely as the next.
    (byte) => ALPHABET[byte % ALPHABET.length],
  ).join("");
  return characters.match(/.{4}/g)!.join("-");
}

/** The code as it is hashed, however it was typed; null when it cannot be one. */
export function readRecoveryCode(typed: unknown): string | null {
  if (typeof typed !== "string" || typed.length > 100) return null;
  const code = typed
    .toUpperCase()
    .replaceAll(/[\s-]/g, "")
    .replaceAll("O", "0")
    .replaceAll(/[IL]/g, "1");
  return code.length === GROUPS * GROUP &&
    [...code].every((character) => ALPHABET.includes(character))
    ? code
    : null;
}

const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/CrOS/, "ChromeOS"],
  [/Windows/, "Windows"],
  [/Mac OS X|Macintosh/, "Mac"],
  [/Linux/, "Linux"],
];

/** What Settings calls a device, such as "Safari on iPhone", from what its browser says it is. */
export function deviceName(userAgent: string | null): string | null {
  const find = (names: [RegExp, string][]) =>
    names.find(([pattern]) => pattern.test(userAgent ?? ""))?.[1];
  const browser = find(BROWSERS);
  const system = find(SYSTEMS);
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system ?? null;
}
