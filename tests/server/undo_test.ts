// Taking back what an agent did: an earlier revision's content becomes the newest again, and the
// learner undoes everything one label changed since a time. Over both storages.
import { describe, expect, test } from "bun:test";
import type {
  AgentChangesReply,
  AgentLabelsReply,
  LessonsReply,
  Problem,
  RevisionReply,
  ShelfReply,
  UndoReply,
} from "../../src/shared/api/v1.d.ts";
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

const shelf = async (app: AgentApp, headers: Headers) =>
  await readJson<ShelfReply>(await app.call("GET", "/api/v1/shelf", headers));

const send = (
  app: AgentApp,
  headers: Headers,
  lessonId: string,
  title: string,
  base?: string,
) =>
  app.call(
    "POST",
    `/api/v1/lessons/${lessonId}/revisions${base ? `?base=${base}` : ""}`,
    headers,
    authoredLesson(title),
  );

async function undo(
  app: AgentApp,
  headers: Headers,
  labelId: string,
  since?: number,
) {
  const reply = await app.call(
    "POST",
    `/api/v1/agent-labels/${labelId}/undo`,
    headers,
    { since },
  );
  expect(reply.status).toBe(200);
  return await readJson<UndoReply>(reply);
}

describe.each(STORAGES)("over %s storage", (storage) => {
  test("an update with an earlier revision's content brings it back as the newest", async () => {
    const app = await agentApp(storage);
    const first = await app.lesson(OWNER, "First");
    const { lessonId } = first;
    const { headers } = await app.label(OWNER);
    const update = async (title: string, base: string) =>
      await readJson<RevisionReply>(
        await send(app, headers, lessonId, title, base),
      );
    const second = await update("Second", first.revisionId);
    const third = await update("First", second.revisionId);
    expect(third.revisionNumber).toBe(3);
    expect(third.revisionId).not.toBe(first.revisionId);
    expect(third.fingerprint).toBe(first.fingerprint);
    // Sent again after a lost reply, it is the same revision and not a fourth.
    expect((await update("First", second.revisionId)).revisionId).toBe(
      third.revisionId,
    );
    const [lesson] = (await shelf(app, headers)).lessons;
    expect(lesson).toMatchObject({
      title: "First",
      latestRevisionId: third.revisionId,
      latestRevisionNumber: 3,
      sameAsLatest: [first.revisionId],
    });
    // Back and forth, as often as it takes.
    const fourth = await update("Second", third.revisionId);
    const fifth = await update("First", fourth.revisionId);
    expect(fifth.revisionNumber).toBe(5);
    expect(
      (await shelf(app, headers)).lessons[0].sameAsLatest.toSorted(),
    ).toEqual([first.revisionId, third.revisionId].toSorted());
    // Every listing shows the plain fingerprint.
    const { revisions } = await readJson<LessonsReply>(
      await app.call("GET", "/api/v1/lessons", headers),
    );
    expect(new Set(revisions.map(({ fingerprint }) => fingerprint)).size).toBe(
      2,
    );
    // From a base that is not the newest it is stale, as any update is.
    const stale = await send(
      app,
      headers,
      lessonId,
      "Second",
      third.revisionId,
    );
    expect(stale.status).toBe(409);
    expect((await readJson<Problem>(stale)).code).toBe("revision.stale");
  });

  test("a token that names no base gets the revision its document already is, as before", async () => {
    const app = await agentApp(storage);
    const first = await app.lesson(OWNER, "First");
    const bearer = { authorization: `Bearer ${app.token}` };
    await send(app, bearer, first.lessonId, "Second");
    const again = await send(app, bearer, first.lessonId, "First");
    expect(again.status).toBe(201);
    expect((await readJson<RevisionReply>(again)).revisionId).toBe(
      first.revisionId,
    );
    expect((await shelf(app, bearer)).lessons[0].title).toBe("Second");
  });

  test("undo puts every kind of change back, and only that label's", async () => {
    const app = await agentApp(storage);
    const cookie = await app.cookie(OWNER);
    const one = await app.lesson(OWNER, "One");
    const two = await app.lesson(OWNER, "Two");
    const three = await app.lesson(OWNER, "Three");
    await app.call("PUT", "/api/v1/shelf/tags", cookie, {
      lessonIds: [one.lessonId],
      add: ["mine"],
    });
    const before = await shelf(app, cookie);
    const bad = await app.label(OWNER, "Leaked");
    const good = await app.label(OWNER, "Good");
    const tag = (headers: Headers, lessonId: string, body: object) =>
      app.call("PUT", "/api/v1/shelf/tags", headers, {
        lessonIds: [lessonId],
        ...body,
      });

    await tag(good.headers, three.lessonId, { add: ["kept"] });
    await tag(bad.headers, one.lessonId, { add: ["spam"], remove: ["mine"] });
    await tag(bad.headers, one.lessonId, { add: ["more"] });
    const changed = await readJson<RevisionReply>(
      await send(app, bad.headers, one.lessonId, "Worse", one.revisionId),
    );
    await send(app, bad.headers, one.lessonId, "Worst", changed.revisionId);
    await app.call("PUT", "/api/v1/shelf/archive", bad.headers, {
      lessonIds: [one.lessonId, two.lessonId],
      archived: true,
    });
    await app.call("DELETE", `/api/v1/lessons/${two.lessonId}`, bad.headers);
    const added = await readJson<RevisionReply>(
      await app.call(
        "POST",
        "/api/v1/lessons",
        bad.headers,
        authoredLesson("Planted"),
      ),
    );

    const list = await readJson<AgentChangesReply>(
      await app.call(
        "GET",
        `/api/v1/agent-labels/${bad.label.id}/changes`,
        cookie,
      ),
    );
    expect(
      Object.fromEntries(
        list.lessons.map(({ title, actions, agents }) => [
          title,
          [actions, agents],
        ]),
      ),
    ).toEqual({
      Worst: [["tags", "update", "archive"], ["tester"]],
      Two: [["archive", "delete"], ["tester"]],
      Planted: [["add"], ["tester"]],
    });

    // Turning it off first, as after a leak, still leaves the way back.
    await app.call("DELETE", `/api/v1/agent-labels/${bad.label.id}`, cookie);
    const labels = async () =>
      await readJson<AgentLabelsReply>(
        await app.call("GET", "/api/v1/agent-labels", cookie),
      );
    expect((await labels()).former).toEqual([
      {
        id: bad.label.id,
        name: "Leaked",
        turnedOffAt: app.clock.now,
        lessonsChanged: 3,
        threadsChanged: 0,
        notesChanged: 0,
      },
    ]);
    expect(await undo(app, cookie, bad.label.id)).toEqual({
      undone: 3,
      failed: 0,
      left: 0,
    });

    const after = await shelf(app, cookie);
    const about = ({ lessons }: ShelfReply) =>
      Object.fromEntries(
        lessons.map(({ title, tags, archived }) => [title, { tags, archived }]),
      );
    expect(about(after)).toEqual({
      ...about(before),
      Three: { tags: ["kept"], archived: false },
    });
    expect(after.deleted.map(({ lessonId }) => lessonId)).toEqual([
      added.lessonId,
    ]);
    // Progress on the original is not outdated: the newest revision says the same.
    const lesson = after.lessons.find(({ title }) => title === "One");
    expect(lesson?.sameAsLatest).toEqual([one.revisionId]);

    // Once is enough.
    expect((await labels()).former).toEqual([]);
    expect(await undo(app, cookie, bad.label.id)).toEqual({
      undone: 0,
      failed: 0,
      left: 0,
    });
  });

  test("undo reaches back only as far as the learner says", async () => {
    const app = await agentApp(storage);
    const cookie = await app.cookie(OWNER);
    const { lessonId } = await app.lesson(OWNER, "One");
    const { headers, label } = await app.label(OWNER);
    const tag = (add: string) =>
      app.call("PUT", "/api/v1/shelf/tags", headers, {
        lessonIds: [lessonId],
        add: [add],
      });
    await tag("early");
    app.clock.now += 3_600_000;
    const since = app.clock.now;
    await tag("late");
    expect((await undo(app, cookie, label.id, since)).undone).toBe(1);
    expect((await shelf(app, cookie)).lessons[0].tags).toEqual(["early"]);
    expect((await undo(app, cookie, label.id)).undone).toBe(1);
    expect((await shelf(app, cookie)).lessons[0].tags).toEqual([]);
  });

  test("a lesson somebody else deleted since stays deleted, and its change stays listed", async () => {
    const app = await agentApp(storage);
    const cookie = await app.cookie(OWNER);
    const { lessonId } = await app.lesson(OWNER, "One");
    const first = await app.label(OWNER, "First");
    const second = await app.label(OWNER, "Second");
    await app.call("PUT", "/api/v1/shelf/tags", first.headers, {
      lessonIds: [lessonId],
      add: ["x"],
    });
    await app.call("DELETE", `/api/v1/lessons/${lessonId}`, second.headers);
    expect(await undo(app, cookie, first.label.id)).toEqual({
      undone: 0,
      failed: 1,
      left: 0,
    });
    expect((await shelf(app, cookie)).deleted.length).toBe(1);
  });

  test("a large batch goes back over several requests", async () => {
    const app = await agentApp(storage);
    const cookie = await app.cookie(OWNER);
    const ids: string[] = [];
    for (let index = 0; index < 60; index++) {
      ids.push((await app.lesson(OWNER, `Lesson ${index}`)).lessonId);
    }
    const { headers, label } = await app.label(OWNER);
    await app.call("PUT", "/api/v1/shelf/archive", headers, {
      lessonIds: ids,
      archived: true,
    });
    expect(await undo(app, cookie, label.id)).toMatchObject({ left: 10 });
    expect(await undo(app, cookie, label.id)).toMatchObject({ left: 0 });
    expect(
      (await shelf(app, cookie)).lessons.some(({ archived }) => archived),
    ).toBe(false);
  });

  test("only the learner's own browser sees or undoes changes, and only their own", async () => {
    const app = await agentApp(storage);
    const { lessonId } = await app.lesson(OWNER, "One");
    const { headers, label } = await app.label(OWNER);
    await app.call("PUT", "/api/v1/shelf/archive", headers, {
      lessonIds: [lessonId],
      archived: true,
    });
    const path = `/api/v1/agent-labels/${label.id}`;
    const bearer = { authorization: `Bearer ${app.token}` };
    for (const [who, status] of [
      [headers, 403],
      [bearer, 401],
      [{}, 401],
    ] as const) {
      expect((await app.call("GET", `${path}/changes`, who)).status).toBe(
        status,
      );
      expect((await app.call("POST", `${path}/undo`, who, {})).status).toBe(
        status,
      );
    }
    const cookie = await app.cookie(OWNER);
    const elsewhere = { ...cookie, origin: "https://evil.test" };
    expect((await app.call("POST", `${path}/undo`, elsewhere, {})).status).toBe(
      403,
    );
    const stranger = await app.cookie(STRANGER);
    expect(
      await readJson(await app.call("GET", `${path}/changes`, stranger)),
    ).toEqual({ lessons: [], threads: [], notes: [] });
    expect((await undo(app, stranger, label.id)).undone).toBe(0);
    for (const since of ["soon", -1, 1.5]) {
      expect(
        (await app.call("POST", `${path}/undo`, cookie, { since })).status,
      ).toBe(422);
    }
    expect((await shelf(app, cookie)).lessons[0].archived).toBe(true);
  });
});
