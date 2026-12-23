// What the shelf shows: a search over titles and Concept names, the state filters with their counts,
// archived lessons kept apart, and the groups a long list falls into.
import { expect, test } from "bun:test";
import {
  arrange,
  marked,
  match,
  terms,
} from "../../src/client/library/shelf-view.js";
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
