// Lesson tags: the route's rules for the learner and for an agent's token, the Turso queries held to
// the same answers as the in-memory repository, the migration that tags the lessons already there,
// and the plugin's script for agents.
import { expect, test } from "bun:test";
import type {
  Problem,
  ShelfReply,
  TagsChangedReply,
  TagsReply,
} from "../../src/shared/api/v1.d.ts";
import { resolveLesson } from "../../src/shared/authoring/resolver.js";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import {
  FixtureLessonRepository,
  type LessonRepository,
  type ResolvedLesson,
  TursoLessonRepository,
} from "../../src/server/repositories/lessons.ts";
import { migrationHistory } from "../../src/server/migrations.ts";
import {
  authoredLesson,
  DEMO_LESSON as fixture,
} from "../support/demo-lesson.ts";
import { readJson } from "../support/json.ts";
import { run } from "../support/process.ts";
import { sqliteClient } from "../support/sqlite-client.ts";
import { stubAuthenticator } from "../support/stub-auth.ts";

const ORIGIN = "http://localhost";
const ACCOUNT = FIXTURE_ACCOUNT.id;
const OWNER = "learn_pat_ownertoken_" + "o".repeat(43);

async function resolved(title: string): Promise<ResolvedLesson> {
  const result = await resolveLesson(authoredLesson(title));
  expect(result.valid).toBe(true);
  return result as ResolvedLesson;
}

async function harness() {
  const dependencies = await fixtureDependencies();
  dependencies.lessons = new FixtureLessonRepository(fixture, ACCOUNT);
  dependencies.auth = stubAuthenticator({
    writer: { accountId: ACCOUNT, scopes: ["lessons:write"] },
    reader: { accountId: ACCOUNT, scopes: ["lessons:read"] },
    [OWNER]: { accountId: ACCOUNT, scopes: ["lessons:read", "lessons:write"] },
    stranger: { accountId: "someone-else", scopes: ["lessons:write"] },
  });
  const app = createApp(dependencies);
  const setCookie = await dependencies.sessions.issue(new Request(ORIGIN), {
    accountId: ACCOUNT,
    displayName: "Josh",
  });
  const cookie = { cookie: setCookie.split(";")[0] };
  const change = (body: unknown, headers: Record<string, string> = cookie) =>
    app(
      new Request(`${ORIGIN}/api/v1/shelf/tags`, {
        method: "PUT",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
  const get = (path: string, headers: Record<string, string> = cookie) =>
    app(new Request(`${ORIGIN}${path}`, { headers }));
  return { app, change, get, lessons: dependencies.lessons };
}

test("the learner and an agent change the same tags, which the shelf and the tag list show", async () => {
  const h = await harness();
  const id = String(fixture.lessonId);
  const other = await h.lessons.createLesson(ACCOUNT, await resolved("Other"));

  const added = await h.change({
    lessonIds: [id, other.lessonId, id],
    add: ["Tokio", "#tokio", "Async Rust"],
  });
  expect(added.status).toBe(200);
  expect((await readJson<TagsChangedReply>(added)).lessons).toEqual([
    { lessonId: id, tags: ["async-rust", "tokio"] },
    { lessonId: other.lessonId, tags: ["async-rust", "tokio"] },
  ]);

  // An agent renames a tag on one lesson: the old name off, the new one on, in one request.
  const renamed = await h.change(
    { lessonIds: [id], add: ["async"], remove: ["async-rust"] },
    { authorization: "Bearer writer" },
  );
  expect((await readJson<TagsChangedReply>(renamed)).lessons).toEqual([
    { lessonId: id, tags: ["async", "tokio"] },
  ]);
  const shelf = await readJson<ShelfReply>(await h.get("/api/v1/shelf"));
  expect(
    Object.fromEntries(shelf.lessons.map((l) => [l.lessonId, l.tags])),
  ).toEqual({
    [id]: ["async", "tokio"],
    [other.lessonId]: ["async-rust", "tokio"],
  });
  const list = await h.get("/api/v1/tags", { authorization: "Bearer reader" });
  expect(await readJson<TagsReply>(list)).toEqual({
    tags: [
      { tag: "async", lessons: 1 },
      { tag: "async-rust", lessons: 1 },
      { tag: "tokio", lessons: 2 },
    ],
  });
});

test("tagging refuses a visitor, a read-only token, another site, someone else's lesson and what cannot be a tag", async () => {
  const h = await harness();
  const lessonIds = [String(fixture.lessonId)];
  const body = { lessonIds, add: ["tokio"] };
  const refusal = async (response: Promise<Response>) => {
    const answer = await response;
    const { detail } = await readJson<Problem>(answer);
    return [answer.status, detail] as const;
  };
  expect((await refusal(h.change(body, {})))[0]).toBe(401);
  expect((await refusal(h.get("/api/v1/tags", {})))[0]).toBe(401);
  expect(
    (await refusal(h.change(body, { authorization: "Bearer reader" })))[0],
  ).toBe(403);
  const elsewhere = {
    authorization: "Bearer writer",
    origin: "https://elsewhere.example",
  };
  expect((await refusal(h.change(body, elsewhere)))[0]).toBe(403);
  expect(
    (await refusal(h.change(body, { authorization: "Bearer stranger" })))[0],
  ).toBe(404);
  for (const bad of [
    null,
    { lessonIds },
    { lessonIds, add: [], remove: [] },
    { lessonIds: [], add: ["tokio"] },
    { lessonIds, add: "tokio" },
    { lessonIds, add: Array(21).fill("tokio") },
    { lessonIds: Array(501).fill("x"), add: ["tokio"] },
  ]) {
    const [status, detail] = await refusal(h.change(bad));
    expect(status).toBe(422);
    expect(detail).toStartWith("Send lessonIds");
  }
  const markup = { lessonIds, add: ["fine", "<img src=x>"] };
  expect(await refusal(h.change(markup))).toEqual([
    422,
    expect.stringContaining('"<img src=x>" cannot be a tag.'),
  ]);
  expect((await h.lessons.shelf(ACCOUNT))[0].tags).toEqual([]);
});

test("the Turso queries for tags agree with the in-memory repository", async () => {
  const db = await sqliteClient();
  for (const id of [ACCOUNT, "someone-else"]) {
    await db.execute({
      sql: "INSERT INTO accounts(id, display_name, created_at) VALUES (?, ?, ?)",
      args: [id, id, 0],
    });
  }
  const answers = async (lessons: LessonRepository) => {
    const first = await lessons.createLesson(ACCOUNT, await resolved("First"));
    const second = await lessons.createLesson(
      ACCOUNT,
      await resolved("Second"),
    );
    const foreign = await lessons.createLesson(
      "someone-else",
      await resolved("Foreign"),
    );
    const names = new Map([
      [first.lessonId, "First"],
      [second.lessonId, "Second"],
      [foreign.lessonId, "Foreign"],
    ]);
    const all = [...names.keys(), "unknown"];
    const change = async (ids: string[], add: string[], remove: string[]) =>
      (await lessons.setTags(ACCOUNT, ids, { add, remove }))
        .map(({ lessonId, tags }) => [names.get(lessonId), tags] as const)
        .sort();
    return [
      await change(all, ["tokio", "async"], []),
      await change(all, ["tokio"], ["never-there"]),
      await change([first.lessonId], ["io"], ["async"]),
      await change([foreign.lessonId, "unknown"], ["tokio"], []),
      await lessons.tags(ACCOUNT),
      await lessons.tags("someone-else"),
      (await lessons.shelf(ACCOUNT))
        .filter(({ lessonId }) => names.has(lessonId))
        .map(({ title, tags }) => [title, tags] as const)
        .sort(),
    ];
  };
  const turso = await answers(new TursoLessonRepository(db));
  expect(turso).toEqual(
    await answers(new FixtureLessonRepository(fixture, "nobody")),
  );
  expect(turso.at(-1)).toEqual([
    ["First", ["io", "tokio"]],
    ["Second", ["async", "tokio"]],
  ]);
});

test("the migration files every lesson already there under tokio, for its owner, and no later one", async () => {
  const db = await sqliteClient();
  for (const id of [ACCOUNT, "someone-else"]) {
    await db.execute({
      sql: "INSERT INTO accounts(id, display_name, created_at) VALUES (?, ?, ?)",
      args: [id, id, 0],
    });
  }
  const lessons = new TursoLessonRepository(db);
  const shown = await lessons.createLesson(ACCOUNT, await resolved("Shown"));
  const away = await lessons.createLesson(ACCOUNT, await resolved("Away"));
  await lessons.createLesson("someone-else", await resolved("Theirs"));
  await lessons.setArchived(ACCOUNT, [away.lessonId], true);
  await lessons.setTags(ACCOUNT, [shown.lessonId], { add: ["io"], remove: [] });

  const migration = (await migrationHistory()).find(
    ({ version }) => version === "006_tag_existing_lessons.sql",
  );
  const sql = migration!.sql.replace(/--.*$/gm, "").trim().replace(/;$/, "");
  await db.execute(sql);
  await lessons.createLesson(ACCOUNT, await resolved("Later"));
  expect(
    Object.fromEntries(
      (await lessons.shelf(ACCOUNT)).map(({ title, tags }) => [title, tags]),
    ),
  ).toEqual({ Shown: ["io", "tokio"], Away: ["tokio"], Later: [] });
  expect(await lessons.tags("someone-else")).toEqual([
    { tag: "tokio", lessons: 1 },
  ]);
});

test("the plugin's scripts tag a new lesson and list, add, remove and rename tags", async () => {
  const h = await harness();
  const id = String(fixture.lessonId);
  const server = Bun.serve({ port: 0, fetch: h.app });
  const scripts = new URL(
    "../../public/plugin/skills/lesson/scripts/",
    import.meta.url,
  ).pathname;
  const script = async (name: string, ...args: string[]) => {
    const result = await run("bun", [`${scripts}${name}`, ...args], {
      env: {
        LEARN_TOKEN: OWNER,
        LEARN_BASE_URL: `http://127.0.0.1:${server.port}`,
      },
    });
    expect(result.stdout + result.stderr).not.toContain(OWNER);
    return result;
  };
  const tags = (...args: string[]) => script("tags.mjs", ...args);
  try {
    expect((await tags("list")).stdout).toBe("No tags yet.\n");
    const document = new URL(
      "../../fixtures/authoring/valid/demo-without-ids.json",
      import.meta.url,
    ).pathname;
    const submitted = await script(
      "submit.mjs",
      document,
      "--tag",
      "Rust",
      "--tag",
      "async",
    );
    expect(submitted.code, submitted.stdout + submitted.stderr).toBe(0);
    expect(submitted.stdout).toContain("tags:        async, rust");

    expect((await tags("add", "Tokio", "--all")).stdout).toBe(
      "Added Tokio on 2 lessons.\n",
    );
    expect((await tags("remove", "tokio", id)).stdout).toBe(
      "Removed tokio on 1 lesson.\n",
    );
    expect((await tags("rename", "Rust", "rustlang")).stdout).toBe(
      "Renamed Rust to rustlang on 1 lesson.\n",
    );
    expect((await tags("list")).stdout).toBe(
      "async\t1\nrustlang\t1\ntokio\t1\n",
    );
    const listed = await tags("lessons", "tokio");
    expect(listed.stdout.trim().split("\n")).toHaveLength(1);
    expect(listed.stdout).toEndWith("\tasync, rustlang, tokio\n");

    const refused = await tags("add", "a,b", id);
    expect(refused.code).toBe(1);
    expect(refused.stdout).toContain("422");
    expect((await tags("rename", "missing", "x")).code).toBe(1);
    for (const wrong of [[], ["add", "tokio"], ["list", OWNER]]) {
      expect((await tags(...wrong)).code).toBe(2);
    }
  } finally {
    await server.stop(true);
  }
});
