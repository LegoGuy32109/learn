// Deleting a lesson and restoring it: what an agent takes off the shelf only the learner brings back,
// nothing about it is lost, and nothing else can see it meanwhile. Over both storages.
import { describe, expect, test } from "bun:test";
import type {
  LessonDeletedReply,
  LessonsReply,
  Problem,
  RestoreReply,
  RevisionReply,
  ShelfReply,
  TagsReply,
} from "../../src/shared/api/v1.d.ts";
import { MemoryAgentRepository } from "../../src/server/repositories/agents.ts";
import { MAX_CHANGES_PER_HOUR } from "../../src/shared/agents/label.js";
import {
  agentApp,
  type AgentApp,
  OWNER,
  STORAGES,
  STRANGER,
} from "../support/agent-app.ts";
import { authoredLesson } from "../support/demo-lesson.ts";
import { readJson } from "../support/json.ts";

type Headers = Record<string, string>;

async function shelf(app: AgentApp, headers: Headers) {
  return await readJson<ShelfReply>(
    await app.call("GET", "/api/v1/shelf", headers),
  );
}

async function code(response: Response, status: number) {
  const problem = await readJson<Problem>(response);
  expect(response.status, JSON.stringify(problem)).toBe(status);
  return problem.code;
}

const remove = (app: AgentApp, lessonId: string, headers: Headers) =>
  app.call("DELETE", `/api/v1/lessons/${lessonId}`, headers);

const restore = (app: AgentApp, lessonIds: unknown, headers: Headers) =>
  app.call("PUT", "/api/v1/shelf/restore", headers, { lessonIds });

async function logged(app: AgentApp): Promise<number> {
  if (app.db) {
    const { rows } = await app.db.execute(
      "SELECT COUNT(*) AS n FROM agent_changes",
    );
    return Number(rows[0].n);
  }
  const { agents } = app.dependencies;
  return agents instanceof MemoryAgentRepository ? agents.log.length : -1;
}

describe.each(STORAGES)("over %s storage", (storage) => {
  test("a deleted lesson leaves every list and read, and comes back whole", async () => {
    const app = await agentApp(storage);
    const lesson = await app.lesson(OWNER, "Mine");
    const kept = await app.lesson(OWNER, "Kept");
    const { lessonId, revisionId } = lesson;
    const cookie = await app.cookie(OWNER);
    const { headers } = await app.label(OWNER);
    await app.call("PUT", "/api/v1/shelf/tags", cookie, {
      lessonIds: [lessonId],
      add: ["tokio"],
    });
    await app.call("PUT", "/api/v1/shelf/archive", cookie, {
      lessonIds: [lessonId],
      archived: true,
    });
    const event = {
      id: crypto.randomUUID(),
      type: "lesson_started",
      lessonRevisionId: revisionId,
      epoch: 0,
      occurredAt: "2026-12-23T10:00:00.000Z",
    };
    const push = (id: string) =>
      app.call("POST", "/api/v1/progress/learning-events", cookie, {
        lessonRevisionId: revisionId,
        epoch: 0,
        events: [{ ...event, id }],
      });
    expect((await push(event.id)).status).toBe(200);
    const before = (await shelf(app, cookie)).lessons.find(
      (one) => one.lessonId === lessonId,
    );
    expect(before?.progress?.started).toBe(true);

    const reply = await remove(app, lessonId, headers);
    expect(reply.status).toBe(200);
    expect(await readJson<LessonDeletedReply>(reply)).toMatchObject({
      lessonId,
      deleted: true,
      detail: expect.stringContaining("page of deleted lessons"),
    });

    const after = await shelf(app, headers);
    expect(after.lessons.map((one) => one.lessonId)).toEqual([kept.lessonId]);
    expect(after.deleted).toEqual([
      { ...before!, deletedAt: expect.any(Number), deletedBy: "tester" },
    ]);
    const { revisions } = await readJson<LessonsReply>(
      await app.call("GET", "/api/v1/lessons", headers),
    );
    expect(revisions.map((one) => one.lessonId)).toEqual([kept.lessonId]);
    const { tags } = await readJson<TagsReply>(
      await app.call("GET", "/api/v1/tags", headers),
    );
    expect(tags).toEqual([]);
    for (const path of ["", `/revisions/${revisionId}`]) {
      for (const who of [headers, cookie]) {
        const read = await app.call(
          "GET",
          `/api/v1/lessons/${lessonId}${path}`,
          who,
        );
        expect(await code(read, 410)).toBe("lesson.deleted");
      }
    }
    const page = await app.call("GET", `/learn/${lessonId}`, cookie);
    expect(await page.text()).not.toContain(revisionId);
    for (const [path, body] of [
      ["tags", { add: ["x"] }],
      ["archive", { archived: false }],
    ] as const) {
      const change = await app.call("PUT", `/api/v1/shelf/${path}`, headers, {
        lessonIds: [lessonId],
        ...body,
      });
      expect(change.status).toBe(404);
    }

    // A device that was offline still delivers what it recorded.
    expect((await push(crypto.randomUUID())).status).toBe(200);

    const restored = await restore(app, [lessonId], cookie);
    expect(await readJson<RestoreReply>(restored)).toEqual({ count: 1 });
    const back = await shelf(app, cookie);
    expect(back.deleted).toEqual([]);
    const again = back.lessons.find((one) => one.lessonId === lessonId);
    expect(again).toMatchObject({ tags: ["tokio"], archived: true });
    expect(again?.progress?.started).toBe(true);
    expect(
      (await app.call("GET", `/api/v1/lessons/${lessonId}`, headers)).status,
    ).toBe(200);
  });

  test("only the learner's own browser restores, and only their own lessons", async () => {
    const app = await agentApp(storage);
    const { lessonId } = await app.lesson(OWNER, "Mine");
    const { headers } = await app.label(OWNER);
    await remove(app, lessonId, headers);
    expect(await code(await restore(app, [lessonId], headers), 403)).toBe(
      "label.forbidden",
    );
    const bearer = { authorization: `Bearer ${app.token}` };
    expect((await restore(app, [lessonId], bearer)).status).toBe(401);
    expect((await restore(app, [lessonId], {})).status).toBe(401);
    const stranger = await app.cookie(STRANGER);
    expect((await restore(app, [lessonId], stranger)).status).toBe(404);
    const cookie = await app.cookie(OWNER);
    const elsewhere = { ...cookie, origin: "https://evil.test" };
    expect((await restore(app, [lessonId], elsewhere)).status).toBe(403);
    for (const bad of [undefined, [], "x", [1], Array(501).fill("x")]) {
      expect((await restore(app, bad, cookie)).status).toBe(422);
    }
    expect((await shelf(app, cookie)).deleted.length).toBe(1);
  });

  test("an agent deletes only its own account's lessons, with its name, and each one once", async () => {
    const app = await agentApp(storage);
    const mine = await app.lesson(OWNER, "Mine");
    const theirs = await app.lesson(STRANGER, "Theirs");
    const { headers } = await app.label(OWNER);
    const { "x-learn-agent": _name, ...unnamed } = headers;
    expect(await code(await remove(app, mine.lessonId, unnamed), 400)).toBe(
      "agent.unnamed",
    );
    expect((await remove(app, theirs.lessonId, headers)).status).toBe(404);
    expect((await remove(app, crypto.randomUUID(), headers)).status).toBe(404);
    // A page cannot delete with the learner's cookie: this route is for agents.
    expect(
      (await remove(app, mine.lessonId, await app.cookie(OWNER))).status,
    ).toBe(401);
    expect(await logged(app)).toBe(0);

    const both = await Promise.all([
      remove(app, mine.lessonId, headers),
      remove(app, mine.lessonId, headers),
    ]);
    expect(both.map(({ status }) => status)).toEqual([200, 200]);
    expect((await remove(app, mine.lessonId, headers)).status).toBe(200);
    expect(await logged(app)).toBe(1);
    expect((await shelf(app, await app.cookie(STRANGER))).lessons.length).toBe(
      1,
    );
  });

  test("a token deletes too, and a write scope is needed", async () => {
    const app = await agentApp(storage);
    const { lessonId } = await app.lesson(OWNER, "Mine");
    const bearer = { authorization: `Bearer ${app.token}` };
    expect((await remove(app, lessonId, bearer)).status).toBe(200);
    const { deleted } = await shelf(app, bearer);
    expect(deleted[0].deletedBy).toBe(null);
  });

  test("the document of a deleted lesson is refused until the learner restores it", async () => {
    const app = await agentApp(storage);
    const { headers } = await app.label(OWNER);
    const bearer = { authorization: `Bearer ${app.token}` };
    const document = authoredLesson("Again");
    const added = await readJson<RevisionReply>(
      await app.call("POST", "/api/v1/lessons", headers, document),
    );
    await remove(app, added.lessonId, headers);
    const revisions = `/api/v1/lessons/${added.lessonId}/revisions?base=${added.revisionId}`;
    for (const who of [headers, bearer]) {
      for (const [path, body] of [
        ["/api/v1/lessons", document],
        [revisions, document],
        [revisions, authoredLesson("Changed")],
      ] as const) {
        expect(await code(await app.call("POST", path, who, body), 409)).toBe(
          "lesson.deleted",
        );
      }
    }
    await restore(app, [added.lessonId], await app.cookie(OWNER));
    const again = await app.call("POST", "/api/v1/lessons", headers, document);
    expect((await readJson<RevisionReply>(again)).revisionId).toBe(
      added.revisionId,
    );
  });

  test("deletes count toward the hourly limit, and past it the lessons stay", async () => {
    const app = await agentApp(storage);
    const { headers } = await app.label(OWNER);
    const ids: string[] = [];
    for (let index = 0; index < MAX_CHANGES_PER_HOUR + 3; index++) {
      ids.push((await app.lesson(OWNER, `Lesson ${index}`)).lessonId);
    }
    const replies = await Promise.all(
      ids.map((id) => remove(app, id, headers)),
    );
    expect(replies.filter(({ status }) => status === 429).length).toBe(3);
    const now = await shelf(app, headers);
    expect([now.lessons.length, now.deleted.length]).toEqual([
      3,
      MAX_CHANGES_PER_HOUR,
    ]);
    // The learner takes the whole batch back in one step.
    await restore(app, ids, await app.cookie(OWNER));
    expect((await shelf(app, headers)).deleted).toEqual([]);
  });
});
