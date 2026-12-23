// The reads the phone shelf needs: the account's lessons newest first with each newest revision,
// the revision content to cache, and the page shell that inlines the owner's lesson at a learning
// URL. Every read accepts the browser session cookie or a `lessons:read` bearer token.
import type {
  LessonsReply,
  Problem,
  RevisionReply,
  ShelfReply,
} from "../../src/shared/api/v1.d.ts";
import { parseJson, readJson } from "../support/json.ts";
import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import {
  authoredLesson,
  DEMO_LESSON as fixture,
} from "../support/demo-lesson.ts";
import { resolveLesson } from "../../src/shared/authoring/resolver.js";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import { FixtureLessonRepository } from "../../src/server/repositories/lessons.ts";
import { stubAuthenticator } from "../support/stub-auth.ts";

const ORIGIN = "http://localhost";
const OWNER = "owner-token";
const WRITER_ONLY = "writer-token";
const STRANGER = "stranger-token";

async function harness(
  guests?: "demo" | "closed",
  owner: string = FIXTURE_ACCOUNT.id,
) {
  let now = Date.parse("2026-09-21T12:00:00Z");
  const dependencies = {
    ...(await fixtureDependencies()),
    lessons: new FixtureLessonRepository(fixture, owner, () => now),
    auth: stubAuthenticator({
      [OWNER]: {
        accountId: FIXTURE_ACCOUNT.id,
        scopes: ["lessons:read", "lessons:write"],
      },
      [WRITER_ONLY]: {
        accountId: FIXTURE_ACCOUNT.id,
        scopes: ["lessons:write"],
      },
      [STRANGER]: {
        accountId: "someone-else",
        scopes: ["lessons:read", "lessons:write"],
      },
    }),
    guests,
  };
  const app = createApp(dependencies);
  const call = (path: string, init: RequestInit = {}) =>
    app(new Request(`${ORIGIN}${path}`, init));
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const cookie = async () => {
    const setCookie = await dependencies.sessions.issue(new Request(ORIGIN), {
      accountId: FIXTURE_ACCOUNT.id,
      displayName: "Josh",
    });
    return { cookie: setCookie.split(";")[0] };
  };
  const create = async (title: string, token = OWNER, lessonId?: string) => {
    now += 1000;
    const document = authoredLesson(title);
    const path = lessonId
      ? `/api/v1/lessons/${lessonId}/revisions`
      : "/api/v1/lessons";
    const response = await call(path, {
      method: "POST",
      headers: { ...bearer(token), "content-type": "application/json" },
      body: JSON.stringify(document),
    });
    const text = await response.text();
    expect(response.status, text).toStrictEqual(201);
    return parseJson<RevisionReply>(text);
  };
  return { app, call, bearer, cookie, create };
}

test("the shelf needs an account: 401 for nobody, 403 for a token without lessons:read", async () => {
  const h = await harness();
  const anonymous = await h.call("/api/v1/shelf");
  expect(anonymous.status).toStrictEqual(401);
  expect(anonymous.headers.get("content-type")).toStrictEqual(
    "application/problem+json; charset=utf-8",
  );
  await anonymous.body?.cancel();
  const forbidden = await h.call("/api/v1/shelf", {
    headers: h.bearer(WRITER_ONLY),
  });
  expect(forbidden.status).toStrictEqual(403);
  expect((await readJson<Problem>(forbidden)).detail).toContain("lessons:read");
  const bogus = await h.call("/api/v1/shelf", {
    headers: { cookie: "learn_session=v1.not.real" },
  });
  expect(bogus.status).toStrictEqual(401);
  await bogus.body?.cancel();
});

test("the shelf lists the account's lessons newest first with each newest revision, by cookie or by bearer", async () => {
  const h = await harness();
  const first = await h.create("A lesson from the laptop");
  const second = await h.create("Another lesson");
  await h.create("Not yours", STRANGER);
  const revised = await h.create(
    "A lesson from the laptop, revised",
    OWNER,
    first.lessonId,
  );
  expect(revised.lessonId).toStrictEqual(first.lessonId);
  expect(revised.revisionNumber).toStrictEqual(2);

  for (const headers of [h.bearer(OWNER), await h.cookie()]) {
    const response = await h.call("/api/v1/shelf", { headers });
    expect(response.status).toStrictEqual(200);
    expect(response.headers.get("cache-control")).toStrictEqual(
      "private, no-store",
    );
    const { lessons } = await readJson<ShelfReply>(response);
    expect(lessons.map((lesson) => lesson.title)).toStrictEqual([
      "A lesson from the laptop, revised",
      "Another lesson",
      fixture.title,
    ]);
    expect(lessons[0].lessonId).toStrictEqual(first.lessonId);
    expect(lessons[0].latestRevisionId).toStrictEqual(revised.revisionId);
    expect(lessons[0].latestRevisionNumber).toStrictEqual(2);
    expect(lessons[1].latestRevisionId).toStrictEqual(second.revisionId);
    expect(lessons[0].conceptCount).toStrictEqual(3);
    expect(lessons[0].questionCount).toStrictEqual(fixture.questions.length);
    expect(lessons[2].status).toStrictEqual("published");
    assert(
      lessons.every((lesson) => !("content" in lesson)),
      "the shelf never carries content",
    );
  }
});

test("a revision and a lesson's newest revision are readable with the cookie, and only by their owner", async () => {
  const h = await harness();
  const created = await h.create("Cached on open");
  const cookie = await h.cookie();
  const revision = await h.call(
    `/api/v1/lessons/${created.lessonId}/revisions/${created.revisionId}`,
    { headers: cookie },
  );
  expect(revision.status).toStrictEqual(200);
  const stored = await readJson<RevisionReply>(revision);
  expect(stored.content.title).toStrictEqual("Cached on open");
  expect(stored.content.lessonId).toStrictEqual(created.lessonId);
  expect(stored.content.revisionId).toStrictEqual(created.revisionId);

  const latest = await h.call(`/api/v1/lessons/${created.lessonId}`, {
    headers: cookie,
  });
  expect(latest.status).toStrictEqual(200);
  expect((await readJson<RevisionReply>(latest)).revisionId).toStrictEqual(
    created.revisionId,
  );

  const stranger = await h.call(
    `/api/v1/lessons/${created.lessonId}/revisions/${created.revisionId}`,
    { headers: h.bearer(STRANGER) },
  );
  expect(stranger.status).toStrictEqual(404);
  await stranger.body?.cancel();
  const anonymous = await h.call(`/api/v1/lessons/${created.lessonId}`);
  expect(anonymous.status).toStrictEqual(401);
  await anonymous.body?.cancel();
  const listed = await h.call("/api/v1/lessons", { headers: cookie });
  expect(listed.status).toStrictEqual(200);
  assert(
    (await readJson<LessonsReply>(listed)).revisions.some(
      (entry) => entry.revisionId === created.revisionId,
    ),
  );
});

test("the learning URL inlines the owner's newest revision for the signed-in owner and the featured lesson for anyone else", async () => {
  const h = await harness();
  const created = await h.create("Only the owner sees this inlined");
  const owner = await h.call(`/learn/${created.lessonId}`, {
    headers: await h.cookie(),
  });
  expect(owner.status).toStrictEqual(200);
  const ownerHtml = await owner.text();
  expect(ownerHtml).toContain("Only the owner sees this inlined");
  expect(ownerHtml).toContain('"signedIn":true');

  const guest = await h.call(`/learn/${created.lessonId}`);
  const guestHtml = await guest.text();
  expect(guestHtml.includes("Only the owner sees this inlined")).toStrictEqual(
    false,
  );
  expect(guestHtml).toContain(fixture.title);
  expect(guestHtml).toContain('"signedIn":false');

  const home = await h.call("/", { headers: await h.cookie() });
  expect(await home.text()).toContain(fixture.title);
});

test("a signed-in account is never handed a featured lesson it does not own, because the app would keep it", async () => {
  const h = await harness("closed", "someone-else");
  for (const path of ["/", "/settings", `/learn/${fixture.lessonId}`]) {
    const html = await (
      await h.call(path, { headers: await h.cookie() })
    ).text();
    expect(html).toContain('"signedIn":true');
    expect(html.includes("__LESSON__")).toStrictEqual(false);
  }
});

test("a closed site shows a visitor who is not signed in no lesson, and the owner their lessons", async () => {
  const h = await harness("closed");
  const created = await h.create("Only the owner sees this inlined");
  for (const path of ["/", `/learn/${created.lessonId}`, "/settings"]) {
    const guest = await h.call(path);
    expect(guest.status).toStrictEqual(200);
    const guestHtml = await guest.text();
    expect(guestHtml).toContain("This site is private.");
    expect(guestHtml).toContain("/js/closed.js");
    expect(guestHtml.includes("__LESSON__")).toStrictEqual(false);
    expect(guestHtml.includes(fixture.title)).toStrictEqual(false);
    expect(
      guestHtml.includes("Only the owner sees this inlined"),
    ).toStrictEqual(false);
  }
  const owner = await h.call(`/learn/${created.lessonId}`, {
    headers: await h.cookie(),
  });
  expect(await owner.text()).toContain("Only the owner sees this inlined");
  const shelf = await h.call("/api/v1/shelf");
  expect(shelf.status).toStrictEqual(401);
  await shelf.body?.cancel();
});

test("the in-memory repository behaves like the database one: idempotent fingerprints and owned revisions", async () => {
  const repository = new FixtureLessonRepository(fixture, "owner");
  const resolved = await resolveLesson({
    ...structuredClone(fixture),
    title: "Memory",
  });
  assert(resolved.valid);
  const first = await repository.createLesson("owner", resolved);
  const again = await repository.createLesson("owner", resolved);
  expect(again.revisionId).toStrictEqual(first.revisionId);
  expect(
    (await repository.shelf("owner")).map((lesson) => lesson.title),
  ).toStrictEqual(["Memory", fixture.title]);
  expect(
    await repository.latestRevision("other", first.lessonId),
  ).toStrictEqual(null);
  expect(
    (await repository.latestRevision("owner", first.lessonId))?.revisionId,
  ).toStrictEqual(first.revisionId);
  expect((await repository.featured("owner"))?.title).toStrictEqual(
    fixture.title,
  );
  expect(await repository.featured("other")).toBeNull();
});
