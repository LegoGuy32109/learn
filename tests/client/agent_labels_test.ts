// The labels in Settings: what each call answers with, and how a label reads on the page.
import { expect, test } from "bun:test";
import {
  createLabel,
  listLabels,
  turnOffLabel,
  undoLabel,
} from "../../src/client/agents/labels.js";
import {
  labelFacts,
  labelsView,
  type LabelsState,
} from "../../src/client/agents/labels-view.js";

const label = {
  id: "one",
  name: "ChatGPT",
  phrase: "not-a-real-label",
  prompt: "Remember <this>",
  createdAt: Date.UTC(2026, 11, 1, 12),
  lastUsedAt: null as number | null,
  lessonsChanged: 0,
  threadsChanged: 0,
  notesChanged: 0,
};
const state: LabelsState = {
  labels: [label],
  former: [],
  undo: null,
  done: null,
  max: 10,
  open: null,
  confirm: null,
  copied: null,
  made: null,
  problem: null,
  busy: false,
};

test("a refusal and a lost connection each become one sentence", async () => {
  const refused = async () =>
    Response.json({ detail: "Turn one off first." }, { status: 409 });
  expect(await createLabel("A", refused)).toEqual({
    ok: false,
    message: "Turn one off first.",
  });
  expect(
    await listLabels(async () => {
      throw new TypeError("offline");
    }),
  ).toEqual({ ok: false, message: "No connection. Labels need one." });
  expect(
    await listLabels(async () => new Response("<html>", { status: 502 })),
  ).toMatchObject({ ok: false });
});

test("turning a label off names it in the path and expects no body", async () => {
  const calls: string[] = [];
  const outcome = await turnOffLabel("a/b", async (input, init) => {
    calls.push(`${init?.method} ${input}`);
    return new Response(null, { status: 204 });
  });
  expect(outcome.ok).toBe(true);
  expect(calls).toEqual(["DELETE /api/v1/agent-labels/a%2Fb"]);
});

test("a label says when it was used and how many lessons it changed", () => {
  const lastUsedAt = Date.UTC(2026, 11, 22, 12);
  expect(labelFacts(label)).toBe("Not used yet");
  expect(labelFacts({ ...label, lastUsedAt })).not.toContain("changed");
  expect(labelFacts({ ...label, lastUsedAt, lessonsChanged: 1 })).toEndWith(
    "1 lesson changed",
  );
  expect(labelFacts({ ...label, lastUsedAt, lessonsChanged: 4 })).toEndWith(
    "4 lessons changed",
  );
  expect(labelFacts({ ...label, lastUsedAt, threadsChanged: 2 })).toEndWith(
    ", 2 comments changed",
  );
});

test("a name is text wherever it shows, and the prompt shows only when it is opened", () => {
  const name = '<img src=x onerror="alert(1)">';
  const hostile = { ...state, labels: [{ ...label, name }] };
  for (const confirm of [null, "off", "replace"] as const) {
    const html = labelsView({ ...hostile, open: "one", confirm });
    expect(html).not.toContain("<img");
    expect(html).toContain("Remember &lt;this&gt;");
  }
  expect(labelsView(hostile)).not.toContain("Remember");
});

test("an account at its limit reads why there is no form", () => {
  expect(labelsView(state)).toContain("<form>");
  const full = labelsView({ ...state, max: 1 });
  expect(full).not.toContain("<form>");
  expect(full).toContain("Turn one off");
});

test("what a label changed is text too, and an undo asks until nothing is left", async () => {
  const hostile = '<img src=x onerror="alert(1)">';
  const html = labelsView({
    ...state,
    labels: [],
    former: [
      {
        id: "old",
        name: hostile,
        turnedOffAt: Date.now(),
        lessonsChanged: 1,
        threadsChanged: 1,
        notesChanged: 1,
      },
    ],
    undo: {
      id: "old",
      span: "all",
      since: 0,
      lessons: [
        {
          lessonId: "l",
          title: hostile,
          agents: [hostile],
          actions: ["tags", "delete"],
          lastChangedAt: 1,
        },
      ],
      threads: [
        {
          commentId: "c",
          body: `${hostile} ${"long ".repeat(30)}`,
          place: hostile,
          agents: [hostile],
          actions: ["reply", "settle"],
          lastChangedAt: 1,
        },
      ],
      notes: [
        {
          noteId: "n",
          body: hostile,
          agents: [hostile],
          actions: ["note", "retire"],
          lastChangedAt: 1,
        },
      ],
    },
  });
  expect(html).not.toContain("<img");
  expect(html).toContain("tags changed, deleted by");
  expect(html).toContain("replied, settled or opened by");
  expect(html).toContain("saved, retired by");
  expect(html).toContain("Undo in 1 lesson, 1 comment and 1 note");

  const replies = [
    { undone: 50, failed: 0, left: 12 },
    { undone: 11, failed: 1, left: 0 },
  ];
  const outcome = await undoLabel("old", 5, async (_input, init) => {
    expect(init?.body).toBe('{"since":5}');
    return Response.json(replies.shift());
  });
  expect(outcome).toEqual({ ok: true, value: { undone: 61, failed: 1 } });
  // A round that moves nothing ends it, whatever the server says is left.
  const stuck = await undoLabel("old", 0, async () =>
    Response.json({ undone: 0, failed: 50, left: 3 }),
  );
  expect(stuck).toEqual({ ok: true, value: { undone: 0, failed: 53 } });
});
