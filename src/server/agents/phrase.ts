import { WORDS } from "./words.ts";

const WORD_COUNT = 5;
const SHAPE = /^[a-z]{3,9}(?:-[a-z]{3,9}){4}$/;

/** A uniform random index below `limit`: values from the uneven end of the range are drawn again. */
function randomIndex(limit: number): number {
  const range = 2 ** 32;
  const [value] = crypto.getRandomValues(new Uint32Array(1));
  return value < range - (range % limit) ? value % limit : randomIndex(limit);
}

/** Five random words. About 51 bits, which the request limits put far out of reach of guessing. */
export function newPhrase(): string {
  return Array.from(
    { length: WORD_COUNT },
    () => WORDS[randomIndex(WORDS.length)],
  ).join("-");
}

/** Whether a header value could be a label, so nonsense never reaches the database. */
export function isPhrase(value: string): boolean {
  return SHAPE.test(value);
}
