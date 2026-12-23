// no-any: every `any` written as a type, in TypeScript or in JSDoc, is reported at its own
// position, and nothing outside a type is.
import { expect, test } from "bun:test";
import { findJsdocAny, lintSource, position } from "../../lint/no-any.ts";

/** The source text each finding points at, in order. */
function reported(source: string): string[] {
  return lintSource("sample.js", source).map(({ start, end }) =>
    source.slice(start, end),
  );
}

/** Finding positions as 1-based `line:column`. */
function positions(source: string): string[] {
  return lintSource("sample.js", source).map(({ start }) =>
    position(source, start),
  );
}

test("any is reported in every type-bearing tag, at its own position", () => {
  const source = [
    "// @ts-check",
    "/**",
    " * @param {any} a",
    " * @param {Array<any>} b",
    " * @returns {Promise<Record<string, any>>}",
    " */",
    "export function f(a, b) { return Promise.resolve({ a, b }); }",
    "/** @type {any} */",
    "export const g = /** @type {any} */ (f);",
    "/** @typedef {{ id: string, value: any }} Row */",
    "/** @template {any} T */",
    "",
  ].join("\n");
  expect(reported(source)).toStrictEqual([
    "any",
    "any",
    "any",
    "any",
    "any",
    "any",
    "any",
  ]);
  expect(positions(source)).toStrictEqual([
    "3:12",
    "4:18",
    "5:37",
    "8:12",
    "9:29",
    "10:36",
    "11:16",
  ]);
});

test("the JSDoc wildcard * is reported where it stands for a whole type", () => {
  expect(findJsdocAny("* @type {*} ")).toStrictEqual([
    {
      start: 9,
      end: 10,
      token: "*",
    },
  ]);
  expect(
    findJsdocAny("* @param {Array<*>} x").map((f) => f.token),
  ).toStrictEqual(["*"]);
  expect(findJsdocAny("* @param {*[]} x").map((f) => f.token)).toStrictEqual([
    "*",
  ]);
});

test("a multi-line type is read across its continuation lines without flagging their *", () => {
  const text = [
    "*",
    " * @typedef {{ valid: true, fingerprint: string,",
    " *   normalizedLesson: Lesson }} Accepted",
    " * @typedef {{ valid: false,",
    " *   detail: any }} Rejected",
    " ",
  ].join("\n");
  expect(findJsdocAny(text).map((finding) => finding.token)).toStrictEqual([
    "any",
  ]);
});

test("prose, names containing any, string literal types and plain comments are not reported", () => {
  const source = [
    "/**",
    " * Accepts any value; returns anything but `any`.",
    " * @param {Many | Company | anyOf} a  Any of these, for any caller.",
    " * @param {\"any\" | 'any'} b",
    " * @param {typeof globalThis.any} c",
    " * @see {@link any}",
    " */",
    "export function f(a, b, c) { return [a, b, c]; }",
    "/* @type {any} is not JSDoc */",
    "// @type {any}",
    "",
  ].join("\n");
  expect(reported(source)).toStrictEqual([]);
});

test("an unclosed type is skipped rather than read past the comment", () => {
  expect(findJsdocAny("* @param {Array<any a")).toStrictEqual([]);
});

test("the any keyword is reported in TypeScript, and a value or string named any is not", () => {
  const source = [
    "const a: any = 1;",
    "const b = a as any;",
    "type Row = Record<string, any>;",
    'const any = "any";',
    "const c: unknown = any;",
    "",
  ].join("\n");
  expect(
    lintSource("sample.ts", source).map(({ start }) => position(source, start)),
  ).toStrictEqual(["1:10", "2:16", "3:27"]);
});
