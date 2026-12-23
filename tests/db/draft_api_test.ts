import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import type {
  LessonsReply,
  RevisionReply,
  ShelfReply,
} from "../../src/shared/api/v1.d.ts";
import { readJson } from "../support/json.ts";
import { DEMO_LESSON as lesson } from "../support/demo-lesson.ts";
import { createApp } from "../../src/app.ts";
import { createDb } from "../../src/server/db.ts";
import { tursoDependencies } from "./support/dependencies.ts";

test("authenticated draft API persists idempotently in Turso", async () => {
  const token = process.env.LEARN_OWNER_TOKEN;
  if (!token) {
    throw new Error("LEARN_OWNER_TOKEN must be set; run bun run db:owner");
  }
  const db = createDb();
  const dependencies = tursoDependencies(db);
  const app = createApp(dependencies);
  const input = structuredClone(lesson);
  input.title = `Turso integration ${crypto.randomUUID()}`;
  assert(input.provenance.status === "provided");
  input.provenance.session_reference = "database-integration-test";
  const request = () =>
    new Request("http://local/api/v1/lessons", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(input),
    });

  let lessonId = "";
  try {
    const first = await app(request());
    expect(first.status).toStrictEqual(201);
    const created = await readJson<RevisionReply>(first);
    lessonId = created.lessonId;
    assert(created.revisionId);
    expect(created.status).toStrictEqual("draft");

    const repeated = await app(request());
    expect(repeated.status).toStrictEqual(201);
    expect((await readJson<RevisionReply>(repeated)).revisionId).toStrictEqual(
      created.revisionId,
    );

    const read = await app(
      new Request(
        `http://local/api/v1/lessons/${created.lessonId}/revisions/${created.revisionId}`,
        { headers: { authorization: `Bearer ${token}` } },
      ),
    );
    expect(read.status).toStrictEqual(200);
    const revision = await readJson<RevisionReply>(read);
    expect(revision.content.sources[0].locator).toStrictEqual(
      input.sources[0].locator,
    );
    const provenance = revision.content.provenance;
    assert(provenance.status === "provided", "the draft carries provenance");
    expect(provenance.session_reference).toStrictEqual(
      "database-integration-test",
    );

    const listed = await app(
      new Request("http://local/api/v1/lessons", {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(listed.status).toStrictEqual(200);
    assert(
      (await readJson<LessonsReply>(listed)).revisions.some(
        (revision) => revision.revisionId === created.revisionId,
      ),
    );

    // The shelf: newest lesson first with its newest revision, by bearer and by the browser cookie.
    const shelf = await app(
      new Request("http://local/api/v1/shelf", {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(shelf.status).toStrictEqual(200);
    const { lessons } = await readJson<ShelfReply>(shelf);
    expect(lessons[0].lessonId).toStrictEqual(created.lessonId);
    expect(lessons[0].latestRevisionId).toStrictEqual(created.revisionId);
    expect(lessons[0].latestRevisionNumber).toStrictEqual(1);
    expect(lessons[0].conceptCount).toStrictEqual(3);
    expect(
      lessons.filter((lesson) => lesson.lessonId === created.lessonId).length,
    ).toStrictEqual(1);

    input.title = `${input.title} (revised)`;
    const revised = await app(
      new Request(`http://local/api/v1/lessons/${created.lessonId}/revisions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(input),
      }),
    );
    expect(revised.status).toStrictEqual(201);
    const second = await readJson<RevisionReply>(revised);
    expect(second.revisionNumber).toStrictEqual(2);

    const owner = await db.execute({
      sql: "SELECT account_id FROM api_tokens WHERE token_prefix = ?",
      args: [token.split("_")[2]],
    });
    const accountId = String(owner.rows[0].account_id);
    const setCookie = await dependencies.sessions.issue(
      new Request("http://local/"),
      { accountId, displayName: "Josh" },
    );
    const byCookie = await app(
      new Request("http://local/api/v1/shelf", {
        headers: { cookie: setCookie.split(";")[0] },
      }),
    );
    expect(byCookie.status).toStrictEqual(200);
    const afterRevision = (await readJson<ShelfReply>(byCookie)).lessons;
    expect(afterRevision[0].lessonId).toStrictEqual(created.lessonId);
    expect(afterRevision[0].latestRevisionId).toStrictEqual(second.revisionId);
    expect(afterRevision[0].latestRevisionNumber).toStrictEqual(2);
    expect(afterRevision[0].title).toStrictEqual(input.title);
    expect(
      afterRevision.filter((lesson) => lesson.lessonId === created.lessonId)
        .length,
    ).toStrictEqual(1);

    const cookieRead = await app(
      new Request(
        `http://local/api/v1/lessons/${created.lessonId}/revisions/${created.revisionId}`,
        { headers: { cookie: setCookie.split(";")[0] } },
      ),
    );
    expect(cookieRead.status).toStrictEqual(200);
    expect(
      (await readJson<RevisionReply>(cookieRead)).content.revisionId,
    ).toStrictEqual(created.revisionId);
    const latest = await app(
      new Request(`http://local/api/v1/lessons/${created.lessonId}`, {
        headers: { cookie: setCookie.split(";")[0] },
      }),
    );
    expect(latest.status).toStrictEqual(200);
    expect((await readJson<RevisionReply>(latest)).revisionId).toStrictEqual(
      second.revisionId,
    );
  } finally {
    if (lessonId) {
      await db.execute({
        sql: "DELETE FROM lesson_sources WHERE lesson_revision_id IN (SELECT id FROM lesson_revisions WHERE lesson_id = ?)",
        args: [lessonId],
      });
      await db.execute({
        sql: "DELETE FROM lesson_revisions WHERE lesson_id = ?",
        args: [lessonId],
      });
      await db.execute({
        sql: "DELETE FROM lessons WHERE id = ?",
        args: [lessonId],
      });
    }
  }
});
