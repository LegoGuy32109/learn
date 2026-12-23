// Putting lessons away and what the shelf says about progress: the archive route's rules, and the
// Turso queries held to the same answers as the in-memory repositories and the shared reducer.
import { expect, test } from "bun:test";
import type {
  ArchiveReply,
  Problem,
  ShelfReply,
} from "../../src/shared/api/v1.d.ts";
import { reduceProgress } from "../../src/shared/learning/progress.js";
import { resolveLesson } from "../../src/shared/authoring/resolver.js";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import type { SyncEvent } from "../../src/server/progress/validation.ts";
import {
  FixtureLessonRepository,
  type ResolvedLesson,
  TursoLessonRepository,
} from "../../src/server/repositories/lessons.ts";
import {
  MemoryProgressRepository,
  TursoProgressRepository,
} from "../../src/server/repositories/progress.ts";
import {
  authoredLesson,
  DEMO_LESSON as fixture,
} from "../support/demo-lesson.ts";
import { readJson } from "../support/json.ts";
import { sqliteClient } from "../support/sqlite-client.ts";
import { stubAuthenticator } from "../support/stub-auth.ts";

const ORIGIN = "http://localhost";
const ACCOUNT = FIXTURE_ACCOUNT.id;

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
    stranger: { accountId: "someone-else", scopes: ["lessons:write"] },
  });
  const app = createApp(dependencies);
  const setCookie = await dependencies.sessions.issue(new Request(ORIGIN), {
    accountId: ACCOUNT,
    displayName: "Josh",
  });
  const cookie = { cookie: setCookie.split(";")[0] };
  const archive = (body: unknown, headers: Record<string, string> = cookie) =>
    app(
      new Request(`${ORIGIN}/api/v1/shelf/archive`, {
        method: "PUT",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
  const shelf = async () =>
    (
      await readJson<ShelfReply>(
        await app(
          new Request(`${ORIGIN}/api/v1/shelf`, { headers: { ...cookie } }),
        ),
      )
    ).lessons;
  return { app, archive, shelf, lessons: dependencies.lessons };
}

test("archiving puts lessons away and restoring brings them back, by cookie or by a write token", async () => {
  const h = await harness();
  const other = await h.lessons.createLesson(ACCOUNT, await resolved("Other"));
  const id = String(fixture.lessonId);

  const away = await h.archive({ lessonIds: [id, id], archived: true });
  expect(away.status).toBe(200);
  expect(await readJson<ArchiveReply>(away)).toEqual({
    archived: true,
    count: 1,
  });
  const states = async () =>
    Object.fromEntries(
      (await h.shelf()).map((lesson) => [lesson.lessonId, lesson.archived]),
    );
  expect(await states()).toEqual({ [other.lessonId]: false, [id]: true });

  // An archived lesson stays readable at its own address.
  const page = await h.lessons.latestRevision(ACCOUNT, id);
  expect(page?.lessonId).toBe(id);

  const back = await h.archive(
    { lessonIds: [id], archived: false },
    { authorization: "Bearer writer" },
  );
  expect(back.status).toBe(200);
  expect(await states()).toEqual({ [other.lessonId]: false, [id]: false });
});

test("archiving refuses a visitor, a read-only token, another site, a bad body and a lesson of someone else", async () => {
  const h = await harness();
  const body = { lessonIds: [String(fixture.lessonId)], archived: true };
  const status = async (response: Promise<Response>) => {
    const answer = await response;
    await readJson<Problem>(answer);
    return answer.status;
  };
  expect(await status(h.archive(body, {}))).toBe(401);
  expect(
    await status(h.archive(body, { authorization: "Bearer reader" })),
  ).toBe(403);
  expect(
    await status(
      h.archive(body, {
        authorization: "Bearer writer",
        origin: "https://elsewhere.example",
      }),
    ),
  ).toBe(403);
  expect(
    await status(h.archive(body, { authorization: "Bearer stranger" })),
  ).toBe(404);
  for (const bad of [
    null,
    { lessonIds: [], archived: true },
    { lessonIds: body.lessonIds },
    { lessonIds: [1], archived: true },
    { lessonIds: Array(501).fill("x"), archived: true },
  ]) {
    expect(await status(h.archive(bad))).toBe(422);
  }
  expect((await h.shelf()).every((lesson) => !lesson.archived)).toBe(true);
});

test("the shelf carries what the search and the state filters need", async () => {
  const h = await harness();
  const [lesson] = await h.shelf();
  expect(lesson.conceptTitles).toEqual(
    fixture.concepts.map((concept) => concept.title),
  );
  expect(lesson.cardCount).toBe(
    fixture.concepts.flatMap((concept) => concept.cards).length,
  );
  expect(lesson.progress).toBeNull();
});

test("the Turso queries for archiving and progress agree with the in-memory ones and with the reducer", async () => {
  const db = await sqliteClient();
  for (const id of [ACCOUNT, "someone-else"]) {
    await db.execute({
      sql: "INSERT INTO accounts(id, display_name, created_at) VALUES (?, ?, ?)",
      args: [id, id, 0],
    });
  }
  const lessons = new TursoLessonRepository(db);
  const first = await lessons.createLesson(ACCOUNT, await resolved("First"));
  const second = await lessons.createLesson(ACCOUNT, await resolved("Second"));
  const foreign = await lessons.createLesson(
    "someone-else",
    await resolved("Foreign"),
  );

  // Archiving skips what the account does not own, repeats safely, and undoes.
  const named = [first.lessonId, foreign.lessonId, "unknown"];
  expect(await lessons.setArchived(ACCOUNT, named, true)).toBe(1);
  expect(await lessons.setArchived(ACCOUNT, named, true)).toBe(1);
  expect(await lessons.setArchived(ACCOUNT, ["unknown"], true)).toBe(0);
  const archived = async () =>
    (await lessons.shelf(ACCOUNT))
      .filter((lesson) => lesson.archived)
      .map((lesson) => lesson.title);
  expect(await archived()).toEqual(["First"]);
  expect((await lessons.shelf("someone-else"))[0].archived).toBe(false);
  expect(await lessons.setArchived(ACCOUNT, [first.lessonId], false)).toBe(1);
  expect(await archived()).toEqual([]);

  // The same events in both repositories: one Card twice, a wrong and a right Wrap-up answer, a
  // right Check answer that must not count, and evidence under an epoch that is then discarded.
  const [concept] = fixture.concepts;
  const event = (type: string, epoch: number, payload = {}): SyncEvent => ({
    id: crypto.randomUUID(),
    type,
    lessonRevisionId: first.revisionId,
    epoch,
    occurredAt: "2026-12-20T10:00:00Z",
    ...payload,
  });
  const answer = (flowKind: string, correct: boolean, conceptId: string) => ({
    flowKind,
    correct,
    conceptId,
  });
  const current = [
    event("lesson_started", 1),
    event("card_seen", 1, { cardId: concept.cards[0].id }),
    event("card_seen", 1, { cardId: concept.cards[0].id }),
    event("card_seen", 1, { cardId: concept.cards[1].id }),
    event("question_answered", 1, answer("check", true, "from-a-check")),
    event("question_answered", 1, answer("wrap_up", false, "missed")),
    event("question_answered", 1, answer("wrap_up", true, String(concept.id))),
  ];
  const turso = new TursoProgressRepository(db);
  const memory = new MemoryProgressRepository();
  for (const repository of [turso, memory]) {
    const scope = {
      lessonId: first.lessonId,
      lessonRevisionId: first.revisionId,
    };
    const old = event("card_seen", 0, { cardId: concept.cards[1].id });
    await repository.push(
      ACCOUNT,
      "learning",
      { ...scope, epoch: 0 },
      [old],
      5,
    );
    await repository.push(
      ACCOUNT,
      "learning",
      { ...scope, epoch: 1 },
      current,
      9,
    );
    // An announced discard: a stream with no evidence yet.
    await repository.push(
      ACCOUNT,
      "learning",
      {
        lessonId: second.lessonId,
        lessonRevisionId: second.revisionId,
        epoch: 2,
      },
      [],
      10,
    );
  }
  const order = (a: { epoch: number }, b: { epoch: number }) =>
    a.epoch - b.epoch;
  const summaries = (await turso.summaries(ACCOUNT)).sort(order);
  expect(summaries).toEqual((await memory.summaries(ACCOUNT)).sort(order));
  const reduced = reduceProgress(fixture, current);
  expect(summaries).toEqual([
    {
      lessonId: first.lessonId,
      lessonRevisionId: first.revisionId,
      epoch: 1,
      revisions: [
        {
          revisionId: first.revisionId,
          cardsSeen: reduced.cardsSeen.size,
          conceptsLearned: reduced.learnedConcepts.size,
        },
      ],
      lastActivityAt: 9,
    },
    {
      lessonId: second.lessonId,
      lessonRevisionId: second.revisionId,
      epoch: 2,
      revisions: [],
      lastActivityAt: null,
    },
  ]);
  expect(await turso.summaries("someone-else")).toEqual([]);
});
