// @ts-check
// What the shelf shows of the lessons it holds: which filter each lesson is in, what a search finds,
// and in which order and groups they appear. Pure over its input, so every rule is unit-tested.

/** @typedef {import("./shelf-model.js").ShelfEntry} ShelfEntry */
/** @typedef {"all"|"in_progress"|"not_started"|"learned"|"archived"|"deleted"} Filter */
/** @typedef {"newest"|"studied"|"title"} Sort */

/**
 * One filter tab. A lesson can be in more than one; an archived one is only in Archived
 * and a deleted one only in Deleted.
 * @type {ReadonlyArray<{ id: Filter, label: string, holds: (entry: ShelfEntry) => boolean }>}
 */
export const FILTERS = [
  { id: "all", label: "All", holds: (entry) => studied(entry) },
  {
    id: "in_progress",
    label: "In progress",
    holds: (entry) => studied(entry) && underway(entry),
  },
  {
    id: "not_started",
    label: "Not started",
    holds: (entry) => studied(entry) && entry.state === "not_started",
  },
  {
    id: "learned",
    label: "Learned",
    holds: (entry) => studied(entry) && entry.state === "learned",
  },
  {
    id: "archived",
    label: "Archived",
    holds: (entry) => entry.archived && entry.deletedAt === null,
  },
  {
    id: "deleted",
    label: "Deleted",
    holds: (entry) => entry.deletedAt !== null,
  },
];

/** @type {ReadonlyArray<{ id: Sort, label: string }>} */
export const SORTS = [
  { id: "newest", label: "Newest first" },
  { id: "studied", label: "Last studied" },
  { id: "title", label: "Title, A to Z" },
];

/** How many started lessons the Continue group holds, so it stays a shortcut and not a second list. */
export const CONTINUE_LIMIT = 3;

const DAY = 24 * 60 * 60 * 1000;

/**
 * @typedef {object} ShelfView
 * @property {string} query
 * @property {Filter} filter
 * @property {Sort} sort
 * @property {string|null} [tag]  Show only lessons with this tag
 */

/**
 * @typedef {object} ShelfRow
 * @property {ShelfEntry} entry
 * @property {string|null} concept  The Concept title the search found, when the lesson's own title does not say it all
 */

/** @typedef {{ id: string, label: string|null, rows: ShelfRow[] }} ShelfGroup */

/**
 * @typedef {object} Arranged
 * @property {Record<Filter, number>} counts  Lessons in each filter that the search and the tag also find
 * @property {TagCount[]} tags  Every tag, and how many lessons the search and the filter find under it
 * @property {ShelfGroup[]} groups
 * @property {string[]} shown  Every lesson ID on screen, in order
 */

/** @typedef {import("../../shared/api/v1.d.ts").TagCount} TagCount */

/**
 * Every tag these lessons carry, in order of name, with how many of them carry it.
 * @param {Iterable<ShelfEntry>} entries
 * @returns {TagCount[]}
 */
export function tagCounts(entries) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const { tags } of entries) {
    for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts]
    .map(([tag, lessons]) => ({ tag, lessons }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
}

/** Neither put away nor deleted. @param {ShelfEntry} entry */
function studied(entry) {
  return !entry.archived && entry.deletedAt === null;
}

/** What "newest" means for a lesson: when it was deleted, or else when it last changed. @param {ShelfEntry} entry */
function arrived(entry) {
  return entry.deletedAt ?? entry.updatedAt;
}

/** Started and not finished, with every Card read or not. @param {ShelfEntry} entry */
function underway(entry) {
  return entry.state === "in_progress" || entry.state === "seen";
}

/** Case and accents never decide whether a search finds something. @param {string} text */
function plain(text) {
  return text
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** The words of a search. @param {string} query */
export function terms(query) {
  return plain(query).split(/\s+/).filter(Boolean);
}

/**
 * How a lesson answers a search: null when a word appears in none of its title, its tags and its
 * Concept titles. A leading "#" searches the tags alone.
 * @param {ShelfEntry} entry
 * @param {string[]} words
 * @returns {{ inTitle: boolean, concept: string|null } | null}
 */
export function match(entry, words) {
  const title = plain(entry.title);
  const tags = entry.tags.map((tag) => `#${plain(tag)}`);
  const beyondTitle = words.filter((word) => !title.includes(word));
  if (!beyondTitle.length) return { inTitle: true, concept: null };
  const missing = beyondTitle.filter(
    (word) => !tags.some((tag) => tag.includes(word)),
  );
  if (!missing.length) return { inTitle: false, concept: null };
  const concepts = entry.conceptTitles.map(plain);
  const everywhere = missing.every((word) =>
    concepts.some((concept) => concept.includes(word)),
  );
  if (!everywhere) return null;
  /** The Concept holding the most of the words the title lacks. */
  const hits = concepts.map(
    (concept) => missing.filter((word) => concept.includes(word)).length,
  );
  return {
    inTitle: false,
    concept: entry.conceptTitles[hits.indexOf(Math.max(...hits))],
  };
}

/** @type {Record<Sort, (a: ShelfEntry, b: ShelfEntry) => number>} */
const COMPARE = {
  newest: (a, b) => arrived(b) - arrived(a) || a.title.localeCompare(b.title),
  studied: (a, b) =>
    b.lastActivityAt - a.lastActivityAt || b.updatedAt - a.updatedAt,
  title: (a, b) =>
    a.title.localeCompare(b.title, undefined, {
      numeric: true,
      sensitivity: "base",
    }),
};

/**
 * Which stretch of time a lesson arrived in: the last week, the last month, or its calendar month.
 * @param {number} time
 * @param {number} now
 * @returns {{ id: string, label: string }}
 */
function period(time, now) {
  if (time <= 0) return { id: "earlier", label: "Earlier" };
  if (now - time < 7 * DAY) return { id: "week", label: "Last 7 days" };
  if (now - time < 30 * DAY) return { id: "month", label: "Last 30 days" };
  const date = new Date(time);
  return {
    id: `${date.getFullYear()}-${date.getMonth() + 1}`,
    label: date.toLocaleDateString(undefined, {
      month: "long",
      year: "numeric",
    }),
  };
}

/**
 * Arrange the shelf. Without a search, All opens with the lessons underway, and newest-first lists
 * carry a heading per period; a lesson is never listed twice. A search ranks title matches first
 * and drops the headings, because what it finds is one short list.
 * @param {ShelfEntry[]} entries
 * @param {ShelfView} view
 * @param {number} [now]
 * @returns {Arranged}
 */
export function arrange(entries, view, now = Date.now()) {
  const words = terms(view.query);
  /** @type {Array<{ entry: ShelfEntry, inTitle: boolean, concept: string|null }>} */
  const found = [];
  for (const entry of entries) {
    const answer = match(entry, words);
    if (answer) found.push({ entry, ...answer });
  }
  /** @param {ShelfEntry} entry */
  const tagged = (entry) => !view.tag || entry.tags.includes(view.tag);
  const counts = /** @type {Record<Filter, number>} */ (
    Object.fromEntries(
      FILTERS.map(({ id, holds }) => [
        id,
        found.filter(({ entry }) => holds(entry) && tagged(entry)).length,
      ]),
    )
  );
  const filter = FILTERS.find(({ id }) => id === view.filter) ?? FILTERS[0];
  const compare = COMPARE[view.sort];
  const inFilter = found.filter(({ entry }) => filter.holds(entry));
  const here = new Map(
    tagCounts(inFilter.map(({ entry }) => entry)).map(({ tag, lessons }) => [
      tag,
      lessons,
    ]),
  );
  // Every tag stays listed, so the row does not move while the learner types. A deleted lesson brings
  // its tags only to the Deleted tab.
  const tags = tagCounts(
    entries.filter(
      ({ deletedAt }) => deletedAt === null || filter.id === "deleted",
    ),
  ).map(({ tag }) => ({
    tag,
    lessons: here.get(tag) ?? 0,
  }));
  const rows = inFilter
    .filter(({ entry }) => tagged(entry))
    .sort(
      (a, b) =>
        Number(b.inTitle) - Number(a.inTitle) || compare(a.entry, b.entry),
    );

  /** @type {ShelfGroup[]} */
  const groups = [];
  /** @param {{ id: string, label: string|null }} heading @param {ShelfRow} row */
  const place = (heading, row) => {
    let group = groups.find(({ id }) => id === heading.id);
    if (!group) {
      group = { ...heading, rows: [] };
      groups.push(group);
    }
    group.rows.push(row);
  };
  const current =
    words.length || filter.id !== "all"
      ? []
      : rows
          .filter(({ entry }) => underway(entry))
          .sort((a, b) => COMPARE.studied(a.entry, b.entry))
          .slice(0, CONTINUE_LIMIT);
  for (const { entry, concept } of current) {
    place({ id: "continue", label: "Continue" }, { entry, concept });
  }
  for (const row of rows) {
    if (current.includes(row)) continue;
    const { entry, concept } = row;
    const heading =
      words.length || view.sort !== "newest"
        ? { id: "rest", label: current.length ? "Everything else" : null }
        : period(arrived(entry), now);
    place(heading, { entry, concept });
  }
  return {
    counts,
    tags,
    groups,
    shown: groups.flatMap((group) =>
      group.rows.map(({ entry }) => entry.lessonId),
    ),
  };
}

/**
 * Split a title around the searched words, so the surface can mark them. A word that only matches
 * without its accents stays unmarked.
 * @param {string} text
 * @param {string[]} words
 * @returns {Array<{ text: string, hit: boolean }>}
 */
export function marked(text, words) {
  if (!words.length) return [{ text, hit: false }];
  const pattern = words
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .sort((a, b) => b.length - a.length)
    .join("|");
  return text
    .split(new RegExp(`(${pattern})`, "giu"))
    .map((part, index) => ({ text: part, hit: index % 2 === 1 }))
    .filter((part) => part.text);
}
