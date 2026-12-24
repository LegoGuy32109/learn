// What an agent with a label can do, and above all what it cannot: reach another account, sign in,
// make progress, manage labels, or change more than the learner agreed to.
import { describe, expect, test } from "bun:test";
import type {
  AgentLabelReply,
  AgentLabelsReply,
  Problem,
  RevisionReply,
  ShelfReply,
} from "../../src/shared/api/v1.d.ts";
import { composeRoutes } from "../../src/app.ts";
import { isPhrase, newPhrase } from "../../src/server/agents/phrase.ts";
import { WORDS } from "../../src/server/agents/words.ts";
import { MAX_CHANGES_PER_HOUR } from "../../src/shared/agents/label.js";
import {
  agentApp,
  type AgentApp,
  ORIGIN,
  OWNER,
  STORAGES,
  STRANGER,
} from "../support/agent-app.ts";
import { authoredLesson } from "../support/demo-lesson.ts";
import { readJson } from "../support/json.ts";

async function code(response: Response, status: number): Promise<string> {
  const problem = await readJson<Problem>(response);
  expect(response.status, JSON.stringify(problem)).toBe(status);
  expect(problem.status).toBe(status);
  return problem.code ?? "";
}

async function shelf(app: AgentApp, headers: Record<string, string>) {
  const response = await app.call("GET", "/api/v1/shelf", headers);
  expect(response.status).toBe(200);
  return (await readJson<ShelfReply>(response)).lessons;
}

/** The change log, read from whichever storage the application has. */
async function log(app: AgentApp) {
  if (app.db) {
    const result = await app.db.execute(
      "SELECT agent, action, lesson_id, before_json, address, user_agent FROM agent_changes ORDER BY id",
    );
    return result.rows.map((row) => ({
      agent: row.agent,
      action: row.action,
      lessonId: row.lesson_id,
      before: JSON.parse(String(row.before_json)),
      address: row.address,
      userAgent: row.user_agent,
    }));
  }
  const { MemoryAgentRepository } =
    await import("../../src/server/repositories/agents.ts");
  const agents = app.dependencies.agents;
  if (!(agents instanceof MemoryAgentRepository)) throw new Error("no log");
  return agents.log.map(
    ({ agent, action, lessonId, before, address, userAgent }) => ({
      agent,
      action,
      lessonId,
      before,
      address,
      userAgent,
    }),
  );
}

test("a phrase is five words from the list, and two are never the same", () => {
  expect(WORDS.length).toBeGreaterThan(1000);
  expect(new Set(WORDS).size).toBe(WORDS.length);
  const phrases = Array.from({ length: 500 }, newPhrase);
  expect(new Set(phrases).size).toBe(500);
  for (const phrase of phrases) {
    expect(isPhrase(phrase)).toBe(true);
    expect(phrase.split("-").every((word) => WORDS.includes(word))).toBe(true);
  }
  // Every part of the list turns up, so the choice is not stuck in one corner of it.
  const used = new Set(phrases.flatMap((phrase) => phrase.split("-")));
  expect(used.size).toBeGreaterThan(900);
});

describe.each(STORAGES)("over %s storage", (storage) => {
  test("a label reads its own account's lessons, tags and progress, and nothing of another's", async () => {
    const app = await agentApp(storage);
    const mine = await app.lesson(OWNER, "Mine");
    const theirs = await app.lesson(STRANGER, "Theirs");
    const { headers } = await app.label(OWNER);
    expect((await shelf(app, headers)).map(({ title }) => title)).toEqual([
      "Mine",
    ]);
    const read = (path: string) => app.call("GET", `/api/v1${path}`, headers);
    expect((await read("/tags")).status).toBe(200);
    expect((await read("/lessons")).status).toBe(200);
    expect((await read(`/lessons/${mine.lessonId}`)).status).toBe(200);
    const scope = `?revision=${mine.revisionId}&epoch=0`;
    for (const stream of ["learning-events", "navigation-events"]) {
      expect((await read(`/progress/${stream}${scope}`)).status).toBe(200);
    }
    expect((await read(`/progress/checkpoint${scope}`)).status).toBe(200);

    const other = `/lessons/${theirs.lessonId}`;
    expect((await read(other)).status).toBe(404);
    expect((await read(`${other}/revisions/${theirs.revisionId}`)).status).toBe(
      404,
    );
    expect(
      (
        await read(
          `/progress/learning-events?revision=${theirs.revisionId}&epoch=0`,
        )
      ).status,
    ).toBe(404);
  });

  test("a label adds, updates, tags and archives in its own account only", async () => {
    const app = await agentApp(storage);
    const theirs = await app.lesson(STRANGER, "Theirs");
    const { headers } = await app.label(OWNER);
    const added = await app.call(
      "POST",
      "/api/v1/lessons",
      headers,
      authoredLesson("Added"),
    );
    expect(added.status).toBe(201);
    const { lessonId, revisionId } = await readJson<RevisionReply>(added);
    const updated = await app.call(
      "POST",
      `/api/v1/lessons/${lessonId}/revisions?base=${revisionId}`,
      headers,
      authoredLesson("Added, second edition"),
    );
    expect(updated.status).toBe(201);
    for (const [path, body] of [
      ["tags", { add: ["tokio"] }],
      ["archive", { archived: true }],
    ] as const) {
      const put = (ids: string[]) =>
        app.call("PUT", `/api/v1/shelf/${path}`, headers, {
          lessonIds: ids,
          ...body,
        });
      expect((await put([lessonId, theirs.lessonId])).status).toBe(200);
      expect((await put([theirs.lessonId])).status).toBe(404);
    }
    const [lesson] = await shelf(app, headers);
    expect(lesson).toMatchObject({
      title: "Added, second edition",
      tags: ["tokio"],
      archived: true,
    });
    const stolen = await app.call(
      "POST",
      `/api/v1/lessons/${theirs.lessonId}/revisions?base=${theirs.revisionId}`,
      headers,
      authoredLesson("Overwritten"),
    );
    expect(stolen.status).toBe(404);
    const [untouched] = await shelf(app, await app.cookie(STRANGER));
    expect(untouched).toMatchObject({
      title: "Theirs",
      tags: [],
      archived: false,
    });
  });

  test("progress, sign-in, devices and labels stay out of an agent's reach", async () => {
    const app = await agentApp(storage);
    const mine = await app.lesson(OWNER, "Mine");
    const { label, headers } = await app.label(OWNER);
    const push = { lessonRevisionId: mine.revisionId, epoch: 0, events: [] };
    for (const [method, path, body] of [
      ["POST", "/api/v1/progress/learning-events", push],
      ["POST", "/api/v1/progress/navigation-events", push],
      ["POST", "/api/v1/sign-in-invites", undefined],
      ["GET", "/api/v1/agent-labels", undefined],
      ["POST", "/api/v1/agent-labels", { name: "Mine too" }],
      ["PUT", `/api/v1/agent-labels/${label.id}`, undefined],
      ["DELETE", `/api/v1/agent-labels/${label.id}`, undefined],
    ] as const) {
      const response = await app.call(method, path, headers, body);
      expect(await code(response, 403), `${method} ${path}`).toBe(
        "label.forbidden",
      );
    }
    const session = await app.call("GET", "/api/v1/session", headers);
    expect(await session.json()).toEqual({
      signedIn: false,
      displayName: null,
    });
  });

  test("a call without a working label says what to do and never shows a real one", async () => {
    const app = await agentApp(storage);
    const { label } = await app.label(OWNER);
    const get = (headers: Record<string, string>) =>
      app.call("GET", "/api/v1/shelf", headers);
    expect(await code(await get({}), 401)).toBe("label.missing");
    for (const wrong of [
      newPhrase(),
      "one-two",
      label.phrase.toUpperCase(),
      `${label.phrase}-extra`,
      "' OR 1=1 --",
      "a".repeat(5000),
    ]) {
      const response = await get({ "x-learn-label": wrong });
      const text = await response.clone().text();
      expect(await code(response, 401), wrong.slice(0, 40)).toBe(
        "label.unknown",
      );
      expect(text).not.toContain(label.phrase);
    }
    // Spaces around it are the copy's fault, not the agent's.
    expect((await get({ "x-learn-label": ` ${label.phrase} ` })).status).toBe(
      200,
    );
    // A bad token keeps the answer it always had.
    expect(await code(await get({ authorization: "Bearer no" }), 401)).toBe("");
  });

  test("turning off or replacing one label stops it at once and leaves the others", async () => {
    const app = await agentApp(storage);
    const cookie = await app.cookie(OWNER);
    const first = await app.label(OWNER, "ChatGPT");
    const second = await app.label(OWNER, "Phone");
    const third = await app.label(OWNER, "Laptop");
    const path = (id: string) => `/api/v1/agent-labels/${id}`;
    const works = async (phrase: string) =>
      (await app.call("GET", "/api/v1/shelf", { "x-learn-label": phrase }))
        .status;

    // Another account's session cannot touch it.
    const stranger = await app.cookie(STRANGER);
    for (const method of ["PUT", "DELETE"]) {
      expect(
        (await app.call(method, path(first.label.id), stranger)).status,
      ).toBe(404);
    }
    expect(await works(first.label.phrase)).toBe(200);

    expect(
      (await app.call("DELETE", path(first.label.id), cookie)).status,
    ).toBe(204);
    const replaced = await app.call("PUT", path(second.label.id), cookie);
    const next = await readJson<AgentLabelReply>(replaced);
    expect(next.name).toBe("Phone");
    expect(next.phrase).not.toBe(second.label.phrase);
    expect(await works(first.label.phrase)).toBe(401);
    expect(await works(second.label.phrase)).toBe(401);
    expect(await works(next.phrase)).toBe(200);
    expect(await works(third.label.phrase)).toBe(200);
    // Once is enough: neither can be turned off or replaced again.
    for (const id of [first.label.id, second.label.id]) {
      expect((await app.call("DELETE", path(id), cookie)).status).toBe(404);
      expect((await app.call("PUT", path(id), cookie)).status).toBe(404);
    }
    const { labels } = await readJson<AgentLabelsReply>(
      await app.call("GET", "/api/v1/agent-labels", cookie),
    );
    expect(labels.map(({ name }) => name).sort()).toEqual(["Laptop", "Phone"]);
  });

  test("ten labels work at once, and only the learner's own browser makes one", async () => {
    const app = await agentApp(storage);
    const cookie = await app.cookie(OWNER);
    const create = (headers: Record<string, string>, body: unknown) =>
      app.call("POST", "/api/v1/agent-labels", headers, body);
    for (const body of [
      {},
      { name: " " },
      { name: 5 },
      { name: "x".repeat(41) },
    ]) {
      expect((await create(cookie, body)).status).toBe(422);
    }
    expect((await create({}, { name: "Guest" })).status).toBe(401);
    expect(
      (
        await create(
          { authorization: `Bearer ${app.token}` },
          { name: "Token" },
        )
      ).status,
    ).toBe(401);
    expect(
      (await create({ ...cookie, origin: "https://evil.test" }, { name: "X" }))
        .status,
    ).toBe(403);
    const made = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        create(cookie, { name: `Agent ${index}` }),
      ),
    );
    expect(made.filter(({ status }) => status === 201).length).toBe(10);
    const refused = made.find(({ status }) => status !== 201)!;
    expect(await code(refused, 409)).toBe("labels.limit");
    // Another account has its own ten.
    expect(
      (await create(await app.cookie(STRANGER), { name: "A" })).status,
    ).toBe(201);
  });

  test("every change needs the agent's name and is logged with what it replaced", async () => {
    const app = await agentApp(storage);
    const lesson = await app.lesson(OWNER, "Mine");
    const { headers } = await app.label(OWNER);
    const named = {
      ...headers,
      "x-forwarded-for": "203.0.113.9, 10.0.0.1",
      "user-agent": "curl/8.5",
    };
    const { "x-learn-agent": _name, ...unnamed } = headers;
    const tag = (sent: Record<string, string>, add: string) =>
      app.call("PUT", "/api/v1/shelf/tags", sent, {
        lessonIds: [lesson.lessonId],
        add: [add],
      });
    expect(await code(await tag(unnamed, "a"), 400)).toBe("agent.unnamed");
    expect(
      await code(
        await tag({ ...unnamed, "x-learn-agent": "x".repeat(61) }, "a"),
        400,
      ),
    ).toBe("agent.unnamed");
    expect(await log(app)).toEqual([]);

    expect((await tag(named, "one")).status).toBe(200);
    expect((await tag(named, "two")).status).toBe(200);
    const document = authoredLesson("New");
    const added = await readJson<RevisionReply>(
      await app.call("POST", "/api/v1/lessons", named, document),
    );
    // The same document again changes nothing, so it leaves no trace and costs nothing.
    const again = await app.call("POST", "/api/v1/lessons", named, document);
    expect((await readJson<RevisionReply>(again)).revisionId).toBe(
      added.revisionId,
    );
    const from = { address: "203.0.113.9", userAgent: "curl/8.5" };
    const { lessonId } = lesson;
    expect(await log(app)).toEqual([
      {
        agent: "tester",
        action: "tags",
        lessonId,
        before: { tags: [] },
        ...from,
      },
      {
        agent: "tester",
        action: "tags",
        lessonId,
        before: { tags: ["one"] },
        ...from,
      },
      {
        agent: "tester",
        action: "add",
        lessonId: added.lessonId,
        before: null,
        ...from,
      },
    ]);
    const { labels } = await readJson<AgentLabelsReply>(
      await app.call("GET", "/api/v1/agent-labels", await app.cookie(OWNER)),
    );
    expect(labels[0]).toMatchObject({
      lessonsChanged: 2,
      lastUsedAt: app.clock.now,
    });
  });

  test("a refused document or an unknown lesson leaves nothing in the log", async () => {
    const app = await agentApp(storage);
    const { headers } = await app.label(OWNER);
    const broken = authoredLesson("Broken");
    broken.concepts[0].cards[0].body[0] += " <script>alert(1)</script>";
    const refused = await app.call("POST", "/api/v1/lessons", headers, broken);
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain("card.body.markup");
    const missing = await app.call("PUT", "/api/v1/shelf/archive", headers, {
      lessonIds: [crypto.randomUUID()],
      archived: true,
    });
    expect(missing.status).toBe(404);
    expect(await log(app)).toEqual([]);
    expect(await shelf(app, headers)).toEqual([]);
  });

  test("the agents of an account change at most a hundred lessons an hour between them", async () => {
    const app = await agentApp(storage);
    const cookie = await app.cookie(OWNER);
    const lesson = await app.lesson(OWNER, "Mine");
    const theirs = await app.lesson(STRANGER, "Theirs");
    const one = (await app.label(OWNER, "One")).headers;
    const two = (await app.label(OWNER, "Two")).headers;
    const other = (await app.label(STRANGER)).headers;
    const flip = (
      headers: Record<string, string>,
      lessonId = lesson.lessonId,
    ) =>
      app.call("PUT", "/api/v1/shelf/archive", headers, {
        lessonIds: [lessonId],
        archived: true,
      });
    // All at once: the count and the row it allows are one step, so none slips past.
    const all = await Promise.all(
      Array.from({ length: MAX_CHANGES_PER_HOUR + 20 }, (_, index) =>
        flip(index % 2 ? one : two),
      ),
    );
    expect(all.filter(({ status }) => status === 200).length).toBe(
      MAX_CHANGES_PER_HOUR,
    );
    const refused = await flip(one);
    expect(refused.headers.get("retry-after")).toBe("3600");
    expect(await code(refused, 429)).toBe("changes.limit");
    // Reading, the learner, a token and another account go on.
    expect((await shelf(app, one)).length).toBe(1);
    expect((await flip(cookie)).status).toBe(200);
    expect((await flip({ authorization: `Bearer ${app.token}` })).status).toBe(
      200,
    );
    expect((await flip(other, theirs.lessonId)).status).toBe(200);
    // A new lesson counts too, and is not stored when it does not fit.
    const added = await app.call(
      "POST",
      "/api/v1/lessons",
      one,
      authoredLesson("Too many"),
    );
    expect(added.status).toBe(429);
    expect((await shelf(app, one)).length).toBe(1);
    app.clock.now += 3_600_001;
    expect((await flip(two)).status).toBe(200);
  });

  test("a call that names more lessons than are left changes none of them", async () => {
    const app = await agentApp(storage);
    const ids: string[] = [];
    for (let index = 0; index < MAX_CHANGES_PER_HOUR + 1; index++) {
      ids.push((await app.lesson(OWNER, `Lesson ${index}`)).lessonId);
    }
    const { headers } = await app.label(OWNER);
    const archive = (lessonIds: string[]) =>
      app.call("PUT", "/api/v1/shelf/archive", headers, {
        lessonIds,
        archived: true,
      });
    expect(await code(await archive(ids), 429)).toBe("changes.limit");
    expect((await shelf(app, headers)).some(({ archived }) => archived)).toBe(
      false,
    );
    expect((await archive(ids.slice(0, 60))).status).toBe(200);
    expect(await code(await archive(ids.slice(60)), 429)).toBe("changes.limit");
    expect((await archive(ids.slice(60, 100))).status).toBe(200);
  });

  test("an update names the revision it was made from, so two agents cannot overwrite each other", async () => {
    const app = await agentApp(storage);
    const lesson = await app.lesson(OWNER, "First");
    const { headers } = await app.label(OWNER);
    const send = (title: string, base: string, sent = headers) =>
      app.call(
        "POST",
        `/api/v1/lessons/${lesson.lessonId}/revisions${base}`,
        sent,
        authoredLesson(title),
      );
    expect(await code(await send("Second", ""), 400)).toBe("base.missing");
    const base = `?base=${lesson.revisionId}`;
    const results = await Promise.all([
      send("Mine", base),
      send("Yours", base),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const stale = results.find(({ status }) => status === 409)!;
    const problem = await readJson<Problem & { latestRevisionId: string }>(
      stale,
    );
    expect(problem.code).toBe("revision.stale");
    const [now] = await shelf(app, headers);
    expect(problem.latestRevisionId).toBe(now.latestRevisionId);
    expect(now.latestRevisionNumber).toBe(2);
    // Only the update that was stored is in the log.
    expect((await log(app)).length).toBe(1);
    const retried = await send("Yours", `?base=${problem.latestRevisionId}`);
    expect(retried.status).toBe(201);
    // A token never had to name a base, and still does not.
    const bearer = { authorization: `Bearer ${app.token}` };
    expect((await send("By token", "", bearer as never)).status).toBe(201);
  });

  test("one setting turns every label off and leaves tokens and the browser alone", async () => {
    const app = await agentApp(storage, { agentApi: "off" });
    const { headers } = await app.label(OWNER);
    const get = (sent: Record<string, string>) =>
      app.call("GET", "/api/v1/shelf", sent);
    expect(await code(await get(headers), 403)).toBe("label.off");
    expect((await get({ authorization: `Bearer ${app.token}` })).status).toBe(
      200,
    );
    expect((await get(await app.cookie(OWNER))).status).toBe(200);
    const guide = await app.call("GET", "/api/v1/guide", headers);
    expect(await guide.text()).toContain("off for now");
  });

  test("the session and a token come before a label", async () => {
    const app = await agentApp(storage);
    await app.lesson(OWNER, "Mine");
    await app.lesson(STRANGER, "Theirs");
    const { headers } = await app.label(STRANGER);
    for (const first of [
      await app.cookie(OWNER),
      { authorization: `Bearer ${app.token}` },
    ]) {
      const lessons = await shelf(app, { ...headers, ...first });
      expect(lessons.map(({ title }) => title)).toEqual(["Mine"]);
    }
  });

  test("the guide fits one page, says whether the label works, and never prints it", async () => {
    const app = await agentApp(storage);
    const { label, headers } = await app.label(OWNER);
    const read = async (sent: Record<string, string>) => {
      const response = await app.call("GET", "/api/v1/guide", sent);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toStartWith("text/markdown");
      return await response.text();
    };
    const plain = await read({});
    expect(plain.length).toBeLessThan(5500);
    expect(plain).toContain(`LEARN=${ORIGIN}/api/v1`);
    expect(plain).not.toContain("Your label works");
    expect(plain).toContain('"code":"challenge"');
    const known = await read(headers);
    expect(known).toContain(
      "**Your label works.** It opens the account of Robin.",
    );
    expect(known).not.toContain(label.phrase);
    const wrong = newPhrase();
    const unknown = await read({ "x-learn-label": wrong });
    expect(unknown).toContain("does not work");
    expect(unknown).not.toContain(wrong);
    expect(label.prompt).toContain(
      `curl -s ${ORIGIN}/api/v1/guide -H "x-learn-label: ${label.phrase}"`,
    );
  });
});

test("every route the guide names exists, with the method it names", async () => {
  const app = await agentApp("memory");
  const text = await (await app.call("GET", "/api/v1/guide")).text();
  const routes = composeRoutes(app.dependencies);
  const commands = [
    ...text
      .replaceAll("\\\n", " ")
      .matchAll(/curl -s( -X (\w+))?([^\n]*)\$LEARN(\/[^\s"?]*)([^\n]*)/g),
  ];
  expect(commands.length).toBeGreaterThan(8);
  for (const [line, , method, before, path, after] of commands) {
    const sends = /--json/.test(before + after);
    const verb = method ?? (sends ? "POST" : "GET");
    expect(
      routes.some(
        (route) =>
          route.method === verb &&
          route.pattern.test(`${ORIGIN}/api/v1${path}`),
      ),
      line,
    ).toBe(true);
    if (verb !== "GET" && !path.includes("resolutions")) {
      expect(line, "a change sends the agent's name").toContain('"$ME"');
    }
  }
});
