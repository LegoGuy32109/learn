// jsdoc-no-any: every `any` inside a JSDoc type is reported at its own position, and nothing
// outside a type is.
import { expect, test } from "bun:test";
import plugin, { findJsdocAny, type RuleContext } from "../../lint/plugin.ts";

/** What the rule reports on a source, run the way the linter runs it: the text and its position. */
function reported(source: string): { text: string; at: string }[] {
  const found: { text: string; at: string }[] = [];
  const context: RuleContext = {
    sourceCode: {
      getAllComments: () =>
        [...source.matchAll(/\/\*([\s\S]*?)\*\//g)].map((match) => ({
          type: "Block",
          value: match[1],
          range: [match.index, match.index + match[0].length],
        })),
      getLocFromIndex(index) {
        const before = source.slice(0, index).split("\n");
        return {
          line: before.length,
          column: before[before.length - 1].length,
        };
      },
    },
    report({ loc: { start, end } }) {
      const line = source.split("\n")[start.line - 1];
      found.push({
        text: line.slice(start.column, end.column),
        at: `${start.line}:${start.column + 1}`,
      });
    },
  };
  plugin.rules["jsdoc-no-any"].create(context).Program();
  return found;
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
  expect(new Set(reported(source).map(({ text }) => text))).toStrictEqual(
    new Set(["any"]),
  );
  expect(reported(source).map(({ at }) => at)).toStrictEqual([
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
