// A comment's thread: the learner and their agents reply, either settles it, an agent answers only what
// it has read, and the learner can take back what a leaked label wrote. Over both storages.
import { describe, expect, test } from "bun:test";
import type {
  AgentChangesReply,
  AgentLabelsReply,
  CommentReply,
  CommentRequest,
  CommentsReply,
  Problem,
  ReplyRequest,
  UndoReply,
} from "../../src/shared/api/v1.d.ts";
import {
  LEARNERS_IN_THREAD,
  MAX_COMMENT,
  MAX_THREAD,
} from "../../src/shared/comments/comment.js";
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

async function start(app: AgentApp, browser: Headers, body = "Why?") {
  const comment: CommentRequest = {
    id: crypto.randomUUID(),
    body,
    surface: "lesson.card",
    path: "/learn/one",
    place: "HTTP cache, Freshness, Card 1 of 2",
    quote: "max-age",
    context: { lessonId: "one" },
    writtenAt: 1,
  };
  const sent = await app.call("POST", PATH, browser, comment);
  expect(sent.status).toBe(201);
  return comment.id;
}

const reply = (
  app: AgentApp,
  headers: Headers,
  id: string,
  body: Partial<ReplyRequest>,
) => app.call("POST", `${PATH}/${id}/replies`, headers, body);

const settle = (
  app: AgentApp,
  headers: Headers,
  id: string,
  settled: unknown,
  after?: string,
) => app.call("PUT", `${PATH}/${id}/settled`, headers, { settled, after });

const thread = (response: Response) => readJson<CommentReply>(response);

const code = async (response: Response) =>
  (await readJson<Problem>(response)).code;

async function list(app: AgentApp, headers: Headers, query: string) {
  const answer = await app.call("GET", `${PATH}?${query}`, headers);
  expect(answer.status).toBe(200);
  return (await readJson<CommentsReply>(answer)).comments;
}

const waiting = async (app: AgentApp, headers: Headers) =>
  (await list(app, headers, "waiting=true")).map(({ body }) => body);

describe.each(STORAGES)("over %s storage", (storage) => {
  test("an agent answers and settles, the learner writes back, and only then it waits again", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent, label } = await app.label(OWNER, "ChatGPT");
    const id = await start(app, browser);
    expect(await waiting(app, agent)).toEqual(["Why?"]);

    app.clock.now += HOUR;
    const first = await reply(app, agent, id, {
      after: id,
      body: " Because. ",
      settle: true,
    });
    expect(first.status).toBe(201);
    const answered = await thread(first);
    expect(answered).toMatchObject({
      changedAt: app.clock.now,
      settledBy: "tester",
      readAt: null,
      replies: [
        {
          from: "agent",
          agent: "tester",
          label: label.name,
          body: "Because.",
          changedAt: app.clock.now,
        },
      ],
    });
    expect(answered.settledAt).toBeNumber();
    expect(await waiting(app, agent)).toEqual([]);

    // Written offline an hour before the answer came, and received after it: it is the last word.
    const mine = crypto.randomUUID();
    const back = await thread(
      await reply(app, browser, id, {
        id: mine,
        body: "Still, why?",
        writtenAt: app.clock.now - HOUR,
      }),
    );
    expect(back.settledAt).toBeNull();
    expect(back.settledBy).toBeNull();
    expect(back.replies.map(({ from }) => from)).toEqual(["agent", "learner"]);
    expect(back.replies[1]).toEqual({
      id: mine,
      from: "learner",
      agent: null,
      label: null,
      body: "Still, why?",
      writtenAt: app.clock.now - HOUR,
      changedAt: app.clock.now,
    });
    expect(await waiting(app, agent)).toEqual(["Why?"]);

    // Read an hour ago is not read now.
    const since = app.clock.now;
    expect(await list(app, agent, `since=${since}`)).toEqual([back]);
    await app.call("PUT", `${PATH}/${id}/read`, browser, {
      at: answered.replies[0].writtenAt,
    });
    await app.call("PUT", `${PATH}/${id}/read`, browser, { at: 1 });
    const [read] = await list(app, browser, "since=0");
    expect(read).toEqual({ ...back, readAt: answered.replies[0].writtenAt });
  });

  test("an agent that did not read the last message is told so, and gets the thread", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: one } = await app.label(OWNER, "One");
    const { headers: two } = await app.label(OWNER, "Two");
    const id = await start(app, browser);
    const body = "Because.";
    for (const answer of [
      await reply(app, one, id, { body }),
      await settle(app, one, id, true),
      await reply(app, one, id, { body, after: "the last one" }),
    ]) {
      expect(answer.status).toBe(400);
      expect(await code(answer)).toBe("after.missing");
    }
    // Both read the comment, and only the first answer gets in.
    const [first, second] = await Promise.all([
      reply(app, one, id, { body, after: id }),
      reply(app, two, id, { body: "Me too.", after: id }),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const late = await settle(app, two, id, true, id);
    expect(late.status).toBe(409);
    const refusal = await readJson<Problem & { comment: CommentReply }>(late);
    expect(refusal.code).toBe("thread.changed");
    expect(refusal.comment.replies).toHaveLength(1);
    expect(refusal.comment.settledAt).toBeNull();
    const now = refusal.comment.replies[0].id;
    expect((await settle(app, two, id, true, now)).status).toBe(200);
  });

  test("the learner edits and deletes their own replies, and deletes an agent's", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent } = await app.label(OWNER);
    const id = await start(app, browser);
    const mine = crypto.randomUUID();
    const twice = { id: mine, body: "More." };
    await reply(app, browser, id, twice);
    // The same reply after a lost answer is stored once, and a new text replaces the old.
    await reply(app, browser, id, twice);
    const again = await reply(app, browser, id, { ...twice, body: "Edited." });
    expect((await thread(again)).replies.map(({ body }) => body)).toEqual([
      "Edited.",
    ]);
    const answered = await thread(
      await reply(app, agent, id, { after: mine, body: "Because." }),
    );
    const theirs = answered.replies[1].id;
    const edit = (replyId: string, headers: Headers) =>
      app.call("PUT", `${PATH}/${id}/replies/${replyId}`, headers, {
        body: "Changed.",
      });
    expect((await edit(mine, browser)).status).toBe(200);
    expect((await edit(theirs, browser)).status).toBe(404);
    for (const replyId of [mine, theirs]) {
      expect((await edit(replyId, agent)).status).toBe(403);
      const removed = await app.call(
        "DELETE",
        `${PATH}/${id}/replies/${replyId}`,
        agent,
      );
      expect(removed.status).toBe(403);
    }
    for (const _again of [1, 2]) {
      const removed = await app.call(
        "DELETE",
        `${PATH}/${id}/replies/${theirs}`,
        browser,
      );
      expect(removed.status).toBe(204);
    }
    const [left] = await list(app, browser, "since=0");
    expect(left.replies.map(({ body }) => body)).toEqual(["Changed."]);
    // The comment goes with its thread.
    await app.call("DELETE", `${PATH}/${id}`, browser);
    const rows = await app.db?.execute("SELECT * FROM comment_replies");
    expect(rows?.rows ?? []).toHaveLength(0);
    expect((await reply(app, browser, id, twice)).status).toBe(404);
  });

  test("nobody else reaches a thread, a token cannot write in it, and wrong bodies are refused", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent } = await app.label(OWNER);
    const id = await start(app, browser);
    const mine = crypto.randomUUID();
    await reply(app, browser, id, { id: mine, body: "More." });
    const stranger = await app.cookie(STRANGER);
    const { headers: theirs } = await app.label(STRANGER);
    const before = await list(app, browser, "since=0");
    const body = "Hello.";
    const tries: [Headers, number][] = [
      [stranger, 404],
      [theirs, 404],
      [{}, 401],
      [{ ...browser, origin: "https://elsewhere.example" }, 403],
      ...(app.db
        ? [[{ authorization: `Bearer ${app.token}` }, 403] as [Headers, number]]
        : []),
    ];
    for (const [headers, status] of tries) {
      expect(
        (await reply(app, headers, id, { body, after: mine })).status,
      ).toBe(status);
      expect((await settle(app, headers, id, true, mine)).status).toBe(status);
    }
    await app.call("PUT", `${PATH}/${id}/replies/${mine}`, stranger, { body });
    await app.call("DELETE", `${PATH}/${id}/replies/${mine}`, stranger);
    await app.call("PUT", `${PATH}/${id}/read`, stranger, { at: 5 });
    // An ID that is in use elsewhere tells nothing about it.
    const own = await start(app, stranger);
    const taken = await reply(app, stranger, own, { id: mine, body });
    expect(await code(taken)).toBe("comment.taken");
    expect(await list(app, browser, "since=0")).toEqual(before);

    for (const wrong of [
      { body: " " },
      { body: "x".repeat(MAX_COMMENT + 1) },
      { body, id: "one" },
    ]) {
      expect((await reply(app, browser, id, wrong)).status).toBe(422);
    }
    expect((await settle(app, browser, id, "yes")).status).toBe(422);
    const read = await app.call("PUT", `${PATH}/${id}/read`, browser, {});
    expect(read.status).toBe(422);
    // What an agent claims about itself is ignored where it could mislead.
    const claimed = await app.call("POST", `${PATH}/${id}/replies`, agent, {
      id: crypto.randomUUID(),
      from: "learner",
      writtenAt: 5,
      body,
      after: mine,
    });
    expect((await thread(claimed)).replies[1]).toMatchObject({
      from: "agent",
      agent: "tester",
    });
  });

  test("a thread has room for the learner when agents have filled theirs", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent, label } = await app.label(OWNER);
    const id = await start(app, browser);
    const { comments } = app.dependencies;
    const draft = () => ({
      id: crypto.randomUUID(),
      body: "Because.",
      by: { labelId: label.id, agent: "tester" },
      writtenAt: 1,
      after: null,
      settled: null,
    });
    let last = id;
    for (let index = 0; index < MAX_THREAD - LEARNERS_IN_THREAD; index++) {
      const next = draft();
      last = next.id;
      expect((await comments.reply(OWNER, id, next)).ok).toBe(true);
    }
    const full = await reply(app, agent, id, { after: last, body: "More." });
    expect(full.status).toBe(409);
    expect(await code(full)).toBe("thread.full");
    for (let index = 0; index < LEARNERS_IN_THREAD; index++) {
      const mine = await reply(app, browser, id, { body: `Mine ${index}` });
      expect(mine.status).toBe(201);
    }
    expect(await code(await reply(app, browser, id, { body: "x" }))).toBe(
      "thread.full",
    );
  });

  test("undo takes a label's replies out, opens what it settled, and keeps what the learner did since", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const good = await app.label(OWNER, "Good");
    const bad = await app.label(OWNER, "Leaked");
    const settled = await start(app, browser, "Settled by it");
    const answered = await start(app, browser, "Answered by it");
    const reopened = await start(app, browser, "Opened by it");
    const learners = await start(app, browser, "The learner went on");
    const gone = await start(app, browser, "Deleted since");

    await reply(app, good.headers, reopened, {
      after: reopened,
      body: "Good.",
      settle: true,
    });
    const opened = (await list(app, browser, "since=0")).find(
      ({ id }) => id === reopened,
    )!;
    app.clock.now += 1000;
    await settle(app, bad.headers, settled, true, settled);
    await reply(app, bad.headers, answered, {
      after: answered,
      body: "Bad.",
      settle: true,
    });
    await reply(app, bad.headers, reopened, {
      after: opened.replies[0].id,
      body: "Bad.",
    });
    await reply(app, bad.headers, learners, {
      after: learners,
      body: "Bad.",
      settle: true,
    });
    await reply(app, bad.headers, gone, { after: gone, body: "Bad." });
    app.clock.now += 1000;
    await reply(app, browser, learners, { body: "I see." });
    await settle(app, browser, learners, true);
    await app.call("DELETE", `${PATH}/${gone}`, browser);
    // Asking for what is so already is not a change.
    const same = await settle(app, bad.headers, settled, true, settled);
    expect(same.status).toBe(200);

    const labels = await readJson<AgentLabelsReply>(
      await app.call("GET", "/api/v1/agent-labels", browser),
    );
    expect(
      Object.fromEntries(
        labels.labels.map(({ name, threadsChanged }) => [name, threadsChanged]),
      ),
    ).toEqual({ Good: 1, Leaked: 4 });
    const path = `/api/v1/agent-labels/${bad.label.id}`;
    const { lessons, threads } = await readJson<AgentChangesReply>(
      await app.call("GET", `${path}/changes`, browser),
    );
    expect(lessons).toEqual([]);
    expect(
      Object.fromEntries(threads.map(({ body, actions }) => [body, actions])),
    ).toEqual({
      "Settled by it": ["settle"],
      "Answered by it": ["reply"],
      "Opened by it": ["reply"],
      "The learner went on": ["reply"],
    });

    const undone = await readJson<UndoReply>(
      await app.call("POST", `${path}/undo`, browser, {}),
    );
    expect(undone).toEqual({ undone: 4, failed: 0, left: 0 });
    const after = await list(app, browser, "since=0");
    expect(
      Object.fromEntries(
        after.map(({ body, replies, settledAt }) => [
          body,
          [replies.map((one) => one.body), settledAt !== null],
        ]),
      ),
    ).toEqual({
      "Settled by it": [[], false],
      "Answered by it": [[], false],
      "Opened by it": [["Good."], true],
      "The learner went on": [["I see."], true],
    });
    expect(after.find(({ id }) => id === reopened)?.settledAt).toBe(
      opened.settledAt,
    );
  });

  test("replies count for the hourly limit, and a refused one does not", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers, label } = await app.label(OWNER);
    const id = await start(app, browser);
    for (let index = 0; index < 3; index++) {
      const refused = await reply(app, headers, id, {
        after: crypto.randomUUID(),
        body: "x",
      });
      expect(refused.status).toBe(409);
    }
    const changes = await app.dependencies.agents.changes(OWNER, label.id, 0);
    expect(changes).toEqual([]);
    for (let index = 0; index < 100; index++) {
      const turn = await settle(app, headers, id, index % 2 === 0, id);
      expect(turn.status).toBe(200);
    }
    const limited = await settle(app, headers, id, true, id);
    expect(limited.status).toBe(429);
    expect((await settle(app, browser, id, true)).status).toBe(200);
  });
});

test("the guide says how to answer a comment", async () => {
  const app = await agentApp("memory");
  const guide = await (await app.call("GET", "/api/v1/guide")).text();
  expect(guide).toContain("comments?waiting=true");
  expect(guide).toContain("thread.changed");
});
