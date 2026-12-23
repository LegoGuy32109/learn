// The page Memory as text: every wording under its note, what agents wrote escaped, and the learner's
// own calls.
import { expect, test } from "bun:test";
import {
  type AllNotes,
  deleteNote,
  editNote,
  type EndedNote,
  gathered,
  type Note,
} from "../../src/client/memory/notes.js";
import {
  notesView,
  type NotesState,
} from "../../src/client/memory/notes-view.js";

const note = (id: string, more: Partial<Note> = {}): Note => ({
  id,
  wordingId: `${id}-now`,
  kind: "known",
  topic: "http",
  body: `Body of ${id}`,
  basis: "said",
  evidence: [],
  from: "agent",
  agent: "claude-code",
  label: "ChatGPT",
  createdAt: Date.UTC(2026, 11, 23, 12),
  ...more,
});
const ended = (id: string, body: string, endedAt: number): EndedNote => ({
  ...note(id, { body, wordingId: `${id}-${endedAt}` }),
  endedAt,
  endedBy: "codex",
});
const state = (
  all: AllNotes | null,
  more: Partial<NotesState> = {},
): NotesState => ({
  all,
  open: null,
  busy: false,
  problem: null,
  said: null,
  ...more,
});

test("earlier wordings stand behind their note, and a retired note behind the others", () => {
  const all = {
    notes: [note("a"), note("b")],
    ended: [
      ended("gone", "Last words", 9),
      ended("a", "Second", 8),
      ended("gone", "First words", 7),
      ended("a", "First", 6),
    ],
  };
  const { standing, retired } = gathered(all);
  expect(standing.map(({ earlier }) => earlier.map((e) => e.body))).toEqual([
    ["Second", "First"],
    [],
  ]);
  expect(retired).toHaveLength(1);
  expect(retired[0].note.body).toBe("Last words");
  expect(retired[0].earlier.map(({ body }) => body)).toEqual(["First words"]);
  const html = notesView(state(all));
  expect(html).toContain("2 earlier wordings");
  expect(html).toContain("1 retired note");
  expect(html).toContain("Retired by codex");
  // A retired note cannot be edited.
  expect(html).not.toContain('data-action="edit:gone"');
  expect(html).toContain('data-action="delete:gone"');
});

test("notes stand in their groups, a guess says so, and the learner's words are named theirs", () => {
  const html = notesView(
    state({
      notes: [
        note("a", { kind: "goal", topic: null }),
        note("b", { kind: "misconception", basis: "inferred" }),
        note("c", { from: "learner", agent: null, label: null }),
      ],
      ended: [],
    }),
  );
  expect(html.match(/<h2[^>]*>([^<]+)/g)?.map((h) => h.split(">")[1])).toEqual([
    "Your goals",
    "What you know",
    "What you mix up",
  ]);
  expect(html.match(/Guess/g)).toHaveLength(1);
  expect(html).toContain("#http · claude-code, through ChatGPT");
  expect(html).toContain("#http · Your own words");
  expect(notesView(state({ notes: [], ended: [] }))).toContain("No notes yet");
  expect(notesView(state(null))).toContain("Loading");
  expect(notesView(state(null, { problem: "No connection." }))).toContain(
    "Try again",
  );
});

test("what an agent wrote is text wherever it shows", () => {
  const evil = '<img src=x onerror="alert(1)">';
  const hostile = { body: evil, topic: evil, agent: evil, label: evil };
  const all = {
    notes: [note("a", hostile)],
    ended: [
      { ...ended("a", evil, 1), ...hostile, endedBy: evil },
      { ...ended("b", evil, 1), ...hostile, endedBy: evil },
    ],
  };
  for (const as of [null, "edit", "delete"] as const) {
    const open = as && { id: "a", as, body: `</textarea>${evil}` };
    const html = notesView(state(all, { open }));
    expect(html).not.toContain("<img");
    expect(html.match(/<\/textarea>/g)?.length ?? 0).toBe(
      as === "edit" ? 1 : 0,
    );
  }
});

test("an edit names the wording the learner saw, and a refusal is one sentence", async () => {
  const calls: Array<[string, string, unknown]> = [];
  const send = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push([init.method ?? "", String(input), init.body]);
    return init.method === "DELETE"
      ? new Response(null, { status: 204 })
      : Response.json({ detail: "Another stands." }, { status: 409 });
  };
  expect(await editNote(note("a"), "Mine", send)).toEqual({
    ok: false,
    status: 409,
    message: "Another stands.",
  });
  expect((await deleteNote("a", send)).ok).toBe(true);
  expect(calls).toEqual([
    ["PUT", "/api/v1/memory/a?base=a-now", '{"body":"Mine"}'],
    ["DELETE", "/api/v1/memory/a", undefined],
  ]);
});
