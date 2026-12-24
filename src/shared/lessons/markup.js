// @ts-check
// The inline markup a Card's heading and paragraphs and a Question's feedback may use. The resolver
// refuses a document with anything else, and the browser shows nothing else, whatever is stored.
//
// Both sides read the text with `pieces`, which knows one exact spelling of each tag. Everything
// that is not one of those spellings is text, so a tag, an attribute or a letter case nobody thought
// of can never reach the page as HTML.

export const MARKUP_COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
];

/** What an author may write, for messages and documents. */
export const MARKUP_ALLOWED =
  '<code>, <em>, <strong>, <sub>, <sup>, <span data-color="red"> and <mark data-color="yellow">';

const COLOR = `(?: data-color="(?:${MARKUP_COLORS.join("|")})")`;
/** One allowed tag, where it starts. A span always names its color; a mark may. */
const TAG = new RegExp(
  `<(?:(code|em|strong|sub|sup)|(span)${COLOR}|(mark)${COLOR}?|/(code|em|strong|sub|sup|span|mark))>`,
  "y",
);
/** Where HTML would start a tag, a comment or a declaration. A `<` before a space or a digit is text. */
const TAG_START = /<(?=[A-Za-z/!?])/g;
/** The longest part of a refused tag a message repeats. */
const QUOTED_MAX = 40;

/**
 * @typedef {{ kind: "text", text: string }
 *   | { kind: "open", name: string, text: string }
 *   | { kind: "close", name: string, text: string }
 *   | { kind: "refused", text: string }} Piece
 */

/**
 * Split authored text into plain text, allowed tags and the start of anything else that HTML would
 * read as a tag.
 * @param {string} source
 * @returns {Piece[]}
 */
function pieces(source) {
  /** @type {Piece[]} */
  const found = [];
  let from = 0;
  for (const { index } of source.matchAll(TAG_START)) {
    if (index > from) {
      found.push({ kind: "text", text: source.slice(from, index) });
    }
    TAG.lastIndex = index;
    const tag = TAG.exec(source);
    if (!tag) {
      found.push({ kind: "refused", text: "<" });
      from = index + 1;
      continue;
    }
    const [text, plain, span, mark, closed] = tag;
    const opened = plain ?? span ?? mark;
    found.push(
      opened
        ? { kind: "open", name: opened, text }
        : { kind: "close", name: closed, text },
    );
    from = index + text.length;
  }
  if (from < source.length) {
    found.push({ kind: "text", text: source.slice(from) });
  }
  return found;
}

/**
 * The refused tag that starts at `index`, short enough for a message.
 * @param {string} source
 * @param {number} index
 */
function quoted(source, index) {
  const text = source.slice(index, index + QUOTED_MAX);
  const end = text.indexOf(">");
  return end < 0 ? `${text}...` : text.slice(0, end + 1);
}

/**
 * Everything in `source` that breaks the markup rule, each named once, in reading order.
 * @param {string} source
 * @returns {{ refused: string[], unpaired: string[] }}
 */
export function markupProblems(source) {
  /** @type {Set<string>} */
  const refused = new Set();
  /** @type {Set<string>} */
  const unpaired = new Set();
  /** @type {{ name: string, text: string }[]} */
  const open = [];
  let index = 0;
  for (const piece of pieces(source)) {
    if (piece.kind === "refused") refused.add(quoted(source, index));
    if (piece.kind === "open") open.push(piece);
    if (piece.kind === "close") {
      if (open.at(-1)?.name === piece.name) open.pop();
      else unpaired.add(piece.text);
    }
    index += piece.text.length;
  }
  for (const { text } of open) unpaired.add(text);
  return { refused: [...refused], unpaired: [...unpaired] };
}

/**
 * Text as HTML text. A character reference such as `&lt;` stays, because the author wrote it to show
 * that character, and inside text it can never become a tag.
 * @param {string} text
 */
function asText(text) {
  return text
    .replace(/&(?!(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);)/gi, "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Plain text, such as an option, as authored text: it reads the same once `renderMarkup` shows it.
 * @param {string} text
 */
export function plainAsMarkup(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}

/**
 * Authored text as HTML that holds only the allowed tags, each one closed. Text the resolver would
 * refuse today shows as it was typed: older revisions were stored before the rule.
 * @param {string} source
 */
export function renderMarkup(source) {
  let html = "";
  /** @type {string[]} */
  const open = [];
  for (const piece of pieces(source)) {
    if (piece.kind === "open") {
      open.push(piece.name);
      html += piece.text;
    } else if (piece.kind === "close") {
      // A closing tag with nothing to close is dropped; one that skips a level closes that level too.
      if (!open.includes(piece.name)) continue;
      while (open.length) {
        const name = open.pop();
        html += `</${name}>`;
        if (name === piece.name) break;
      }
    } else html += asText(piece.text);
  }
  while (open.length) html += `</${open.pop()}>`;
  return html;
}
