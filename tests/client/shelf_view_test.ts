// What the shelf shows: a search over titles and Concept names, the state filters with their counts,
// archived lessons kept apart, and the groups a long list falls into.
import { expect, test } from "bun:test";
import {
  arrange,
  marked,
  match,
  terms,
} from "../../src/client/library/shelf-view.js";
import { normalizeTag } from "../../src/shared/lessons/tags.js";
import type {
  LessonState,
  ShelfEntry,
} from "../../src/client/library/shelf-model.js";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const DAY = 86_400_000;

function entry(
  title: string,
  state: LessonState = "not_started",
  more: Partial<ShelfEntry> = {},
): ShelfEntry {
  return {
    lessonId: title,
    title,
    conceptCount: 3,
    questionCount: 12,
    revisionId: `${title}-1`,
    lesson: null,
    epoch: 0,
    progress: {
      state,
      cardsSeen: new Set(),
      learnedConcepts: new Set(),
      conceptStates: [],
    },
    state,
    conceptsLearned: 0,
    conceptTitles: [],
    archived: false,
    deletedAt: null,
    deletedBy: null,
    tags: [],
    lastActivityAt: 0,
    latestRevisionId: `${title}-1`,
    outdated: false,
    updatedAt: NOW - DAY,
    ...more,
  };
}

const ALL = { query: "", filter: "all", sort: "newest" } as const;
const titles = (arranged: ReturnType<typeof arrange>) =>
  arranged.groups.map((group) => [
    group.label,
    group.rows.map((row) => row.entry.title),
  ]);

test("a search finds words in any order, across the title and the Concept names, ignoring case and accents", () => {
  const lesson = entry("Café queues in Go", "not_started", {
    conceptTitles: ["Back-pressure", "Buffered channels"],
  });
  expect(match(lesson, terms("GO cafe"))).toEqual({
    inTitle: true,
    concept: null,
  });
  expect(match(lesson, terms("go buffered"))).toEqual({
    inTitle: false,
    concept: "Buffered channels",
  });
  expect(match(lesson, terms("go kafka"))).toBeNull();
  expect(match(lesson, terms("  "))).toEqual({ inTitle: true, concept: null });
});

test("title matches come before Concept matches, in one list with no headings", () => {
  const arranged = arrange(
    [
      entry("Newest", "in_progress", {
        conceptTitles: ["Cache keys"],
        updatedAt: NOW,
      }),
      entry("Old cache lesson", "not_started", { updatedAt: NOW - 90 * DAY }),
      entry("Unrelated"),
    ],
    { ...ALL, query: "cache" },
    NOW,
  );
  expect(titles(arranged)).toEqual([[null, ["Old cache lesson", "Newest"]]]);
  expect(arranged.groups[0].rows.map((row) => row.concept)).toEqual([
    null,
    "Cache keys",
  ]);
  expect(arranged.counts.all).toBe(2);
});

test("filters count what the search finds, Seen counts as underway, and an archived lesson is only in Archived", () => {
  const entries = [
    entry("A", "not_started"),
    entry("B", "in_progress"),
    entry("C", "seen"),
    entry("D", "learned"),
    entry("E", "learned", { archived: true }),
  ];
  const { counts, shown } = arrange(entries, ALL, NOW);
  expect(counts).toEqual({
    all: 4,
    in_progress: 2,
    not_started: 1,
    learned: 1,
    archived: 1,
    deleted: 0,
  });
  expect(shown).not.toContain("E");
  expect(arrange(entries, { ...ALL, filter: "archived" }, NOW).shown).toEqual([
    "E",
  ]);
  expect(arrange(entries, { ...ALL, query: "d" }, NOW).counts.learned).toBe(1);
  expect(arrange(entries, { ...ALL, query: "d" }, NOW).counts.archived).toBe(0);
});

test("All opens with the last three lessons underway, then each period, and lists nothing twice", () => {
  const underway = ["one", "two", "three", "four"].map((title, index) =>
    entry(title, "in_progress", { lastActivityAt: NOW - index * DAY }),
  );
  const arranged = arrange(
    [
      ...underway,
      entry("Two weeks", "learned", { updatedAt: NOW - 14 * DAY }),
      entry("October", "learned", {
        updatedAt: Date.parse("2026-10-10T12:00:00Z"),
      }),
      entry("Undated", "learned", { updatedAt: 0 }),
    ],
    ALL,
    NOW,
  );
  expect(titles(arranged)).toEqual([
    ["Continue", ["one", "two", "three"]],
    ["Last 7 days", ["four"]],
    ["Last 30 days", ["Two weeks"]],
    ["October 2026", ["October"]],
    ["Earlier", ["Undated"]],
  ]);
  expect(new Set(arranged.shown).size).toBe(7);
});

test("the other orders drop the periods: by title with numbers in order, and by when it was last studied", () => {
  const entries = [
    entry("Lesson 10"),
    entry("lesson 2", "learned", { lastActivityAt: NOW }),
    entry("Lesson 1"),
  ];
  expect(arrange(entries, { ...ALL, sort: "title" }, NOW).shown).toEqual([
    "Lesson 1",
    "lesson 2",
    "Lesson 10",
  ]);
  expect(arrange(entries, { ...ALL, sort: "studied" }, NOW).shown[0]).toBe(
    "lesson 2",
  );
});

test("the searched words are marked in the title, special characters included", () => {
  expect(marked("What C++ and c share", terms("c++"))).toEqual([
    { text: "What ", hit: false },
    { text: "C++", hit: true },
    { text: " and c share", hit: false },
  ]);
  expect(marked("Untouched", [])).toEqual([{ text: "Untouched", hit: false }]);
});

test("a tag has one spelling, and names like c++ and node.js are tags", () => {
  for (const [typed, tag] of [
    ["Tokio", "tokio"],
    [" #tokio ", "tokio"],
    ["Async  Rust", "async-rust"],
    ["C++", "c++"],
    ["Node.js", "node.js"],
    ["Größe", "größe"],
    ["x".repeat(40), "x".repeat(40)],
  ]) {
    expect(normalizeTag(typed)).toBe(tag);
  }
  for (const typed of ["", " # ", "-x", "a,b", "<b>", "x".repeat(41), "🦀"]) {
    expect(normalizeTag(typed)).toBeNull();
  }
});

test("a tag narrows the list and its counts, every tag stays offered, and a search finds tags after titles", () => {
  const entries = [
    entry("Spawning tasks", "learned", { tags: ["async", "tokio"] }),
    entry("Select", "not_started", { tags: ["tokio"] }),
    entry("Tokio from outside", "not_started", { updatedAt: NOW - 3 * DAY }),
    entry("Old tokio notes", "learned", { tags: ["tokio"], archived: true }),
    entry("Bread", "not_started", { tags: ["cooking"] }),
  ];
  const tokio = arrange(entries, { ...ALL, tag: "tokio" }, NOW);
  expect(tokio.shown).toEqual(["Select", "Spawning tasks"]);
  expect(tokio.counts).toEqual({
    all: 2,
    in_progress: 0,
    not_started: 1,
    learned: 1,
    archived: 1,
    deleted: 0,
  });
  expect(tokio.tags).toEqual([
    { tag: "async", lessons: 1 },
    { tag: "cooking", lessons: 1 },
    { tag: "tokio", lessons: 2 },
  ]);
  // The tags' counts follow the search and the filter; none of them drops out.
  expect(
    arrange(entries, { ...ALL, filter: "learned", query: "spawn" }, NOW).tags,
  ).toEqual([
    { tag: "async", lessons: 1 },
    { tag: "cooking", lessons: 0 },
    { tag: "tokio", lessons: 1 },
  ]);
  expect(arrange(entries, { ...ALL, query: "tokio" }, NOW).shown).toEqual([
    "Tokio from outside",
    "Select",
    "Spawning tasks",
  ]);
  expect(arrange(entries, { ...ALL, query: "#tokio" }, NOW).shown).toEqual([
    "Select",
    "Spawning tasks",
  ]);
  expect(match(entries[0], terms("tasks async"))).toEqual({
    inTitle: false,
    concept: null,
  });
});

test("a deleted lesson is only in Deleted, by when it went, and takes its tags out of the row", () => {
  const entries = [
    entry("Here", "in_progress", { tags: ["tokio"] }),
    entry("Gone first", "in_progress", {
      deletedAt: NOW - 2 * DAY,
      deletedBy: "claude-code",
      tags: ["lost"],
      updatedAt: NOW,
    }),
    entry("Gone last", "learned", {
      deletedAt: NOW - DAY,
      archived: true,
      updatedAt: NOW - 90 * DAY,
    }),
  ];
  const all = arrange(entries, ALL, NOW);
  expect(all.shown).toEqual(["Here"]);
  expect(all.counts).toEqual({
    all: 1,
    in_progress: 1,
    not_started: 0,
    learned: 0,
    archived: 0,
    deleted: 2,
  });
  expect(all.tags).toEqual([{ tag: "tokio", lessons: 1 }]);
  const deleted = arrange(entries, { ...ALL, filter: "deleted" }, NOW);
  expect(deleted.shown).toEqual(["Gone last", "Gone first"]);
  expect(deleted.groups.map(({ id }) => id)).toEqual(["week"]);
  expect(deleted.tags.map(({ tag }) => tag)).toEqual(["lost", "tokio"]);
});
