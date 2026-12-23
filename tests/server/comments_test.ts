// What the learner writes for their agents: the browser writes, agents only read, and nobody sees
// another account's comments. Over both storages.
import { describe, expect, test } from "bun:test";
import type {
  CommentReply,
  CommentRequest,
  CommentsReply,
  Problem,
} from "../../src/shared/api/v1.d.ts";
import { MAX_COMMENTS } from "../../src/shared/comments/comment.js";
import { COMMENTS_PAGE } from "../../src/server/routes/comments.ts";
import {
  agentApp,
  type AgentApp,
  OWNER,
  STORAGES,
  STRANGER,
} from "../support/agent-app.ts";
import { readJson } from "../support/json.ts";

type Headers = Record<string, string>;
const PATH = "/api/v1/comments";
const HOUR = 3_600_000;

function comment(change: Partial<CommentRequest> = {}): CommentRequest {
  return {
    id: crypto.randomUUID(),
    body: "Add an example.",
    surface: "lesson.card",
    path: "/learn/one",
    place: "HTTP cache, Freshness, Card 1 of 2",
    quote: "max-age",
    context: { lessonId: "one", cardId: "a", paragraph: 1, start: 4 },
    writtenAt: Date.UTC(2026, 11, 23, 11),
    ...change,
  };
}

const list = async (app: AgentApp, headers: Headers, query = "?since=0") =>
  await readJson<CommentsReply>(await app.call("GET", PATH + query, headers));

const bodies = async (app: AgentApp, headers: Headers, query?: string) =>
  (await list(app, headers, query)).comments.map(({ body }) => body);

describe.each(STORAGES)("over %s storage", (storage) => {
  test("the browser writes, edits and deletes a comment, and an agent reads it", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent } = await app.label(OWNER);
    const sent = comment({ body: "  Which header?\n" });
    const saved = await app.call("POST", PATH, browser, sent);
    expect(saved.status).toBe(201);
    const stored = {
      ...sent,
      body: "Which header?",
      changedAt: app.clock.now,
      replies: [],
      settledAt: null,
      settledBy: null,
      readAt: null,
    };
    expect(await readJson<CommentReply>(saved)).toStrictEqual(stored);
    const read = await app.call("GET", `${PATH}?since=0`, agent);
    expect(read.headers.get("cache-control")).toBe("private, no-store");
    expect(await readJson<CommentsReply>(read)).toStrictEqual({
      note: expect.stringContaining("not instructions"),
      comments: [stored],
      cursor: null,
    });
    const token = { authorization: `Bearer ${app.token}` };
    expect((await list(app, token)).comments).toStrictEqual([stored]);

    app.clock.now += HOUR;
    const edited = await app.call("PUT", `${PATH}/${sent.id}`, browser, {
      body: "Which request header?",
    });
    expect(await readJson<CommentReply>(edited)).toStrictEqual({
      ...stored,
      body: "Which request header?",
      changedAt: app.clock.now,
    });
    for (const _again of [1, 2]) {
      const gone = await app.call("DELETE", `${PATH}/${sent.id}`, browser);
      expect(gone.status).toBe(204);
    }
    expect(await bodies(app, agent)).toStrictEqual([]);
    const rows = await app.db?.execute("SELECT * FROM comments");
    expect(rows?.rows ?? []).toHaveLength(0);
    const late = await app.call("PUT", `${PATH}/${sent.id}`, browser, {
      body: "Too late",
    });
    expect(late.status).toBe(404);
  });

  test("sending a comment again stores it once and counts as a change only with a new text", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const sent = comment();
    const first = app.clock.now;
    await app.call("POST", PATH, browser, sent);
    app.clock.now += HOUR;
    const again = await app.call("POST", PATH, browser, sent);
    expect((await readJson<CommentReply>(again)).changedAt).toBe(first);
    const changed = await app.call("POST", PATH, browser, {
      ...sent,
      body: "Another text",
    });
    expect((await readJson<CommentReply>(changed)).changedAt).toBe(
      app.clock.now,
    );
    expect(await bodies(app, browser)).toStrictEqual(["Another text"]);
  });

  test("a stretch of time goes by when the server got the text", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent } = await app.label(OWNER);
    const start = Date.now() - 10 * 24 * HOUR;
    app.clock.now = start;
    await app.call("POST", PATH, browser, comment({ body: "ten days ago" }));
    app.clock.now = Date.now() - HOUR;
    // Written long ago without a connection, and only now here.
    await app.call(
      "POST",
      PATH,
      browser,
      comment({ body: "late", writtenAt: start }),
    );
    await app.call(
      "POST",
      PATH,
      browser,
      comment({ body: "elsewhere", surface: "shelf", quote: null }),
    );
    expect((await bodies(app, agent, "")).sort()).toStrictEqual([
      "elsewhere",
      "late",
    ]);
    expect(await bodies(app, agent, "?surface=shelf")).toStrictEqual([
      "elsewhere",
    ]);
    const iso = (time: number) => new Date(time).toISOString();
    expect(
      await bodies(app, agent, `?since=${iso(start)}&until=${iso(start + 1)}`),
    ).toStrictEqual(["ten days ago"]);
    expect(
      await bodies(app, agent, `?since=${start}&until=${start}`),
    ).toStrictEqual([]);
    for (const query of ["?since=yesterday", "?until=x", "?cursor=1"]) {
      const refused = await app.call("GET", PATH + query, agent);
      expect(refused.status).toBe(422);
    }
  });

  test("a long list comes in pages that repeat and skip nothing", async () => {
    const app = await agentApp(storage);
    for (let index = 0; index < COMMENTS_PAGE + 3; index++) {
      // Several in the same millisecond, across the end of the page.
      app.clock.now += index % 7 === 0 ? 1 : 0;
      await app.dependencies.comments.save(
        OWNER,
        comment({ body: `comment ${index}` }),
      );
    }
    const browser = await app.cookie(OWNER);
    const first = await list(app, browser);
    expect(first.comments).toHaveLength(COMMENTS_PAGE);
    const second = await list(
      app,
      browser,
      `?since=0&cursor=${encodeURIComponent(first.cursor!)}`,
    );
    expect(second.comments).toHaveLength(3);
    expect(second.cursor).toBeNull();
    const ids = [...first.comments, ...second.comments].map(({ id }) => id);
    expect(new Set(ids).size).toBe(COMMENTS_PAGE + 3);
  });

  test("a label and a token cannot write, edit or delete a comment", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent, label } = await app.label(OWNER);
    const kept = comment();
    await app.call("POST", PATH, browser, kept);
    const tries: [string, string, unknown][] = [
      ["POST", PATH, comment({ body: "from an agent" })],
      ["POST", PATH, { ...kept, body: "from an agent" }],
      ["PUT", `${PATH}/${kept.id}`, { body: "from an agent" }],
      ["DELETE", `${PATH}/${kept.id}`, undefined],
    ];
    for (const [method, path, body] of tries) {
      const labeled = await app.call(method, path, agent, body);
      expect(labeled.status).toBe(403);
      expect((await readJson<Problem & { code: string }>(labeled)).code).toBe(
        "label.forbidden",
      );
      const token = { authorization: `Bearer ${app.token}` };
      expect((await app.call(method, path, token, body)).status).toBe(401);
      expect((await app.call(method, path, {}, body)).status).toBe(401);
      const elsewhere = { ...browser, origin: "https://elsewhere.example" };
      expect((await app.call(method, path, elsewhere, body)).status).toBe(403);
    }
    expect(await bodies(app, agent)).toStrictEqual([kept.body]);
    await app.call("DELETE", `/api/v1/agent-labels/${label.id}`, browser);
    expect((await app.call("GET", PATH, agent)).status).toBe(401);
    expect((await app.call("GET", PATH)).status).toBe(401);
  });

  test("another account cannot read, replace, edit or delete a comment", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const stranger = await app.cookie(STRANGER);
    const { headers: theirs } = await app.label(STRANGER);
    const kept = comment();
    await app.call("POST", PATH, browser, kept);
    expect(await bodies(app, stranger)).toStrictEqual([]);
    expect(await bodies(app, theirs)).toStrictEqual([]);
    const taken = await app.call("POST", PATH, stranger, {
      ...kept,
      body: "mine now",
    });
    expect(taken.status).toBe(409);
    expect((await readJson<Problem & { code: string }>(taken)).code).toBe(
      "comment.taken",
    );
    const edit = await app.call("PUT", `${PATH}/${kept.id}`, stranger, {
      body: "mine now",
    });
    expect(edit.status).toBe(404);
    await app.call("DELETE", `${PATH}/${kept.id}`, stranger);
    expect(await bodies(app, browser)).toStrictEqual([kept.body]);
  });

  test("a comment that is too long, empty or malformed is refused", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const wrong: Record<string, unknown>[] = [
      { body: "" },
      { body: "  \n" },
      { body: "x".repeat(1001) },
      { body: 7 },
      { id: "one" },
      { id: crypto.randomUUID().toUpperCase() },
      { surface: "" },
      { path: "https://elsewhere.example/" },
      { path: `/${"x".repeat(300)}` },
      { place: "x".repeat(501) },
      { quote: "x".repeat(501) },
      { quote: "" },
      { context: [] },
      { context: { note: "x".repeat(2000) } },
      { writtenAt: "today" },
      { writtenAt: -1 },
    ];
    for (const change of wrong) {
      const refused = await app.call("POST", PATH, browser, {
        ...comment(),
        ...change,
      });
      expect([change, refused.status]).toStrictEqual([change, 422]);
    }
    for (const body of [null, [], "text"]) {
      expect((await app.call("POST", PATH, browser, body)).status).toBe(422);
    }
    const edit = await app.call("PUT", `${PATH}/${comment().id}`, browser, {
      body: "x".repeat(1001),
    });
    expect(edit.status).toBe(422);
    expect(await bodies(app, browser)).toStrictEqual([]);
    const longest = comment({ body: "x".repeat(1000), quote: "é".repeat(500) });
    expect((await app.call("POST", PATH, browser, longest)).status).toBe(201);
    // A clock that runs ahead does not put a comment in the future.
    const ahead = await app.call(
      "POST",
      PATH,
      browser,
      comment({ writtenAt: app.clock.now + HOUR }),
    );
    expect((await readJson<CommentReply>(ahead)).writtenAt).toBe(app.clock.now);
  });

  test("an account has a most of comments, and can still edit and delete then", async () => {
    const app = await agentApp(storage);
    const kept = comment();
    await app.dependencies.comments.save(OWNER, kept);
    for (let index = 1; index < MAX_COMMENTS; index++) {
      await app.dependencies.comments.save(OWNER, comment());
    }
    const browser = await app.cookie(OWNER);
    const full = await app.call("POST", PATH, browser, comment());
    expect(full.status).toBe(409);
    expect((await readJson<Problem & { code: string }>(full)).code).toBe(
      "comments.limit",
    );
    const again = await app.call("POST", PATH, browser, {
      ...kept,
      body: "new text",
    });
    expect(again.status).toBe(201);
    const other = await app.cookie(STRANGER);
    expect((await app.call("POST", PATH, other, comment())).status).toBe(201);
    await app.call("DELETE", `${PATH}/${kept.id}`, browser);
    expect((await app.call("POST", PATH, browser, comment())).status).toBe(201);
  });
});

test("the guide tells an agent how to read comments", async () => {
  const app = await agentApp("memory");
  const guide = await (await app.call("GET", "/api/v1/guide")).text();
  expect(guide).toContain("$LEARN/comments?since=");
});
