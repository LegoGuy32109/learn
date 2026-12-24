// @ts-check
// The parts of a quote: a paragraph, a formula in rows, or lines whose spaces stay.

/** @typedef {import("./types.d.ts").Quote["text"][number]} QuotedPart */

/** A part as one authored text, the way it reads on the page. @param {QuotedPart} part */
export function quotedText(part) {
  if (typeof part === "string") return part;
  if ("lines" in part) return part.lines;
  return part.formula.map((row) => row.join(" ")).join("\n");
}
