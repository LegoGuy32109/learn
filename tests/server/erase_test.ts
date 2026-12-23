// Deleting lessons for good: only the learner, only what was put away, nothing left of it in any table,
// its room free again, and no late device brings it back. Over both storages.
import { describe, expect, test } from "bun:test";
import type {
  AgentLabelsReply,
  CommentReply,
  CommentsReply,
  EraseReply,
  Problem,
  ShelfReply,
} from "../../src/shared/api/v1.d.ts";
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

type Headers = Record<string, string>;

const erase = (app: AgentApp, lessonIds: unknown, headers: Headers) =>
  app.call("PUT", "/api/v1/shelf/erase", headers, { lessonIds });

const shelf = async (app: AgentApp, headers: Headers) =>
  await readJson<ShelfReply>(await app.call("GET", "/api/v1/shelf", headers));

const event = (revisionId: string) => ({
  id: crypto.randomUUID(),
  type: "lesson_started",
  lessonRevisionId: revisionId,
  epoch: 0,
  occurredAt: "2026-12-23T10:00:00.000Z",
});

const push = (app: AgentApp, headers: Headers, revisionId: string) =>
  app.call("POST", "/api/v1/progress/learning-events", headers, {
    lessonRevisionId: revisionId,
    epoch: 0,
    events: [event(revisionId)],
  });

const comment = (app: AgentApp, headers: Headers, lessonId: string) =>
  app.call("POST", "/api/v1/comments", headers, {
    id: crypto.randomUUID(),
    body: "What does this mean?",
    surface: "lesson.card",
    path: `/learn/${lessonId}`,
    place: "A card",
    quote: "a quote",
    context: { lessonId },
    writtenAt: 1,
  });

const archive = (app: AgentApp, lessonIds: string[], headers: Headers) =>
  app.call("PUT", "/api/v1/shelf/archive", headers, {
    lessonIds,
    archived: true,
  });

/** A lesson with something in every table that can name one. */
async function fill(app: AgentApp, account: string, title: string) {
  const cookie = { ...(await app.cookie(account)), origin: ORIGIN };
  const { headers: label } = await app.label(account);
  const lesson = await app.lesson(account, title);
  const { lessonId, revisionId } = lesson;
  await app.call("PUT", "/api/v1/shelf/tags", label, {
    lessonIds: [lessonId],
    add: ["tokio"],
  });
  const second = await app.call(
    "POST",
    `/api/v1/lessons/${lessonId}/revisions?base=${revisionId}`,
    label,
    authoredLesson(`${title}, corrected`),
  );
  expect(second.status).toBe(201);
  expect((await push(app, cookie, revisionId)).status).toBe(200);
  const { progress } = app.dependencies;
  const scope = { lessonId, lessonRevisionId: revisionId, epoch: 0 };
  await progress.push(account, "navigation", scope, [event(revisionId)], 1);
  const written = await comment(app, cookie, lessonId);
  const { id } = await readJson<CommentReply>(written);
  const replied = await app.call(
    "POST",
    `/api/v1/comments/${id}/replies`,
    label,
    { after: id, body: "It means this." },
  );
  expect(replied.status).toBe(201);
  return { cookie, label, lessonId, revisionId };
}

describe.each(STORAGES)("over %s storage", (storage) => {
  test("a lesson that was put away goes with all it had, and nothing brings it back", async () => {
    const app = await agentApp(storage);
    const { cookie, label, lessonId, revisionId } = await fill(
      app,
      OWNER,
      "Going",
    );
    const kept = await fill(app, OWNER, "Kept");
    expect((await archive(app, [lessonId], cookie)).status).toBe(200);

    const gone = await erase(app, [lessonId, kept.lessonId], cookie);
    expect(gone.status).toBe(200);
    // The one still on the shelf is left alone.
    expect((await readJson<EraseReply>(gone)).erased).toEqual([lessonId]);
    // The same request after a lost reply says the same.
    const again = await erase(app, [lessonId], cookie);
    expect((await readJson<EraseReply>(again)).erased).toEqual([lessonId]);

    const now = await shelf(app, cookie);
    expect(now.lessons.map((lesson) => lesson.lessonId)).toEqual([
      kept.lessonId,
    ]);
    expect(now.lessons[0].progress?.started).toBe(true);
    expect(now.lessons[0].tags).toEqual(["tokio"]);
    expect(now.deleted).toEqual([]);
    expect(now.erased).toEqual([lessonId]);
    const read = await app.call("GET", `/api/v1/lessons/${lessonId}`, label);
    expect(read.status).toBe(404);
    const restore = await app.call("PUT", "/api/v1/shelf/restore", cookie, {
      lessonIds: [lessonId],
    });
    expect(restore.status).toBe(404);

    const { comments } = await readJson<CommentsReply>(
      await app.call("GET", "/api/v1/comments?since=0", label),
    );
    expect(comments.map(({ context }) => context.lessonId)).toEqual([
      kept.lessonId,
    ]);

    // A device that was offline sends what it still has.
    const late = await push(app, cookie, revisionId);
    expect(late.status).toBe(404);
    expect((await readJson<Problem>(late)).code).toBe("revision.unknown");
    const said = await comment(app, cookie, lessonId);
    expect(said.status).toBe(404);
    expect((await readJson<Problem>(said)).code).toBe("lesson.erased");
    expect((await shelf(app, cookie)).lessons).toHaveLength(1);

    // An agent that sends the document again makes a new lesson.
    const sent = await app.call(
      "POST",
      "/api/v1/lessons",
      label,
      authoredLesson("Going"),
    );
    expect(sent.status).toBe(201);
    const fresh = await readJson<{ lessonId: string }>(sent);
    expect(fresh.lessonId).not.toBe(lessonId);
  });

  test("a deleted lesson can go too, and undo and Settings do not name it anymore", async () => {
    const app = await agentApp(storage);
    const { cookie, label, lessonId } = await fill(app, OWNER, "Going");
    const deleted = await app.call(
      "DELETE",
      `/api/v1/lessons/${lessonId}`,
      label,
    );
    expect(deleted.status).toBe(200);
    expect((await erase(app, [lessonId], cookie)).status).toBe(200);
    expect((await shelf(app, cookie)).deleted).toEqual([]);
    const { labels } = await readJson<AgentLabelsReply>(
      await app.call("GET", "/api/v1/agent-labels", cookie),
    );
    expect(labels[0]).toMatchObject({ lessonsChanged: 0, threadsChanged: 0 });
    const path = `/api/v1/agent-labels/${labels[0].id}`;
    const changes = await app.call("GET", `${path}/changes?since=0`, cookie);
    expect(await readJson<object>(changes)).toEqual({
      lessons: [],
      threads: [],
      notes: [],
    });
    const undo = await app.call("POST", `${path}/undo`, cookie, { since: 0 });
    expect(await readJson<object>(undo)).toMatchObject({ undone: 0, left: 0 });
    // What the label did still counts for the hour.
    const count = app.db
      ? (await app.db.execute("SELECT * FROM agent_changes")).rows
      : (app.dependencies.agents as unknown as { log: unknown[] }).log;
    expect(count).toHaveLength(4);
    expect(JSON.stringify(count)).not.toContain(lessonId);
    expect(JSON.stringify(count)).not.toContain("tokio");
  });

  test("only the learner, in the browser, and only their own", async () => {
    const app = await agentApp(storage);
    const { cookie, label, lessonId } = await fill(app, OWNER, "Mine");
    await archive(app, [lessonId], cookie);
    const refused = await erase(app, [lessonId], label);
    expect(refused.status).toBe(403);
    expect((await readJson<Problem>(refused)).code).toBe("label.forbidden");
    const token = { authorization: `Bearer ${app.token}` };
    expect((await erase(app, [lessonId], token)).status).toBe(401);
    expect((await erase(app, [lessonId], {})).status).toBe(401);
    const elsewhere = { ...cookie, origin: "https://elsewhere.test" };
    expect((await erase(app, [lessonId], elsewhere)).status).toBe(403);
    const stranger = { ...(await app.cookie(STRANGER)), origin: ORIGIN };
    expect((await erase(app, [lessonId], stranger)).status).toBe(404);
    expect((await erase(app, [], cookie)).status).toBe(422);
    expect((await erase(app, "all", cookie)).status).toBe(422);
    const { lessons, erased } = await shelf(app, cookie);
    expect(lessons).toHaveLength(1);
    expect(erased).toEqual([]);
    expect((await shelf(app, stranger)).erased).toEqual([]);
  });
});

test("every table that names a lesson is emptied of it, and the test lesson has a row in each", async () => {
  const app = await agentApp("sql");
  const db = app.db!;
  const { cookie, label, lessonId } = await fill(app, OWNER, "Going");
  await fill(app, STRANGER, "Theirs");
  await archive(app, [lessonId], cookie);
  await app.call("DELETE", `/api/v1/lessons/${lessonId}`, label);
  const { rows: revisions } = await db.execute({
    sql: "SELECT id FROM lesson_revisions WHERE lesson_id = ?",
    args: [lessonId],
  });
  expect(revisions).toHaveLength(2);
  const ids = [lessonId, ...revisions.map(({ id }) => String(id))];
  /** How many rows of each table have one of these IDs anywhere. */
  const naming = async () => {
    const tables = await db.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    const found: Record<string, number> = {};
    for (const { name } of tables.rows) {
      const { rows } = await db.execute(`SELECT * FROM ${String(name)}`);
      const count = rows.filter((row) =>
        ids.some((id) => JSON.stringify(row).includes(id)),
      ).length;
      if (count) found[String(name)] = count;
    }
    return found;
  };
  const columns = await db.execute(
    "SELECT DISTINCT m.name AS tab FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name LIKE '%lesson%_id'",
  );
  const before = await naming();
  for (const { tab } of columns.rows) {
    if (tab === "listings" || tab === "erased_lessons") continue;
    expect([tab, (before[String(tab)] ?? 0) > 0]).toEqual([tab, true]);
  }
  expect((await erase(app, [lessonId], cookie)).status).toBe(200);
  expect(await naming()).toEqual({ erased_lessons: 1 });
  const broken = await db.execute("SELECT * FROM pragma_foreign_key_check");
  expect(broken.rows).toEqual([]);
});
