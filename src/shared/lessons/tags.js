// @ts-check
// How a tag is written, for the server and the browser alike.

export const MAX_TAG_LENGTH = 40;

/** Letters and digits of any language, joined by the marks names like c++, c# and node.js need. */
const TAG = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}.+#_-]*$/u;

/**
 * The one spelling of a tag: lower case, with hyphens for spaces and no leading "#", so "Tokio" and
 * "#tokio" are the same tag. Null when it cannot be a tag.
 * @param {string} text
 * @returns {string|null}
 */
export function normalizeTag(text) {
  const tag = text
    .normalize("NFKC")
    .trim()
    .replace(/^#+\s*/, "")
    .toLowerCase()
    .replace(/\s+/g, "-");
  return tag.length <= MAX_TAG_LENGTH && TAG.test(tag) ? tag : null;
}
