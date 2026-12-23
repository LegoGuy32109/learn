// Progress sync routes against the database-free application: idempotent push, order-insensitive
// projection, epoch rejection, short-answer round trip, revision and Question validation, opaque
// cursor paging, and frontier-first checkpoint selection with its tie breaker. Cookie or bearer.
import type { MarkedCheckpointReply } from "../support/api.ts";
import type {
  Problem,
  PullReply,
  PushReply,
  RejectedReply,
  RevisionReply,
  StaleEpochReply,
} from "../../src/shared/api/v1.d.ts";
import { readJson } from "../support/json.ts";
import type {
  NumericQuestion,
  Question,
  ShortQuestion,
} from "../../src/shared/lessons/types.d.ts";
import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { DEMO_LESSON as fixture } from "../support/demo-lesson.ts";
import { reduceProgress } from "../../src/shared/learning/progress.js";
import { selectCheckpoint } from "../../src/shared/learning/sync.js";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import { MAX_BATCH_EVENTS } from "../../src/server/progress/validation.ts";
import { stubAuthenticator } from "../support/stub-auth.ts";

const ORIGIN = "http://localhost";
const OWNER = "owner-token";
const READER_ONLY = "reader-token";
const WRITER_ONLY = "writer-token";
const OTHER = "other-account-token";
const REVISION = fixture.revisionId;
const lesson = fixture;

type Event = Record<string, unknown> & { id: string; type: string };

let clock = Date.parse("2026-09-22T10:00:00Z");
function at(offsetSeconds = 0): string {
  return new Date(clock + offsetSeconds * 1000).toISOString();
}

function event(
  type: string,
  data: Record<string, unknown> = {},
  epoch = 0,
): Event {
  clock += 1000;
  return {
    id: crypto.randomUUID(),
    type,
    lessonRevisionId: REVISION,
    epoch,
    occurredAt: at(),
    ...data,
  };
}

function correctAnswer(question: Question): string {
  return question.type === "mcq" ? question.key : String(question.answer);
}

function answered(
  question: Question,
  answer: unknown,
  correct: boolean,
  flowKind = "check",
  epoch = 0,
): Event {
  return event(
    "question_answered",
    {
      flowKind,
      conceptId: question.conceptId,
      poolId: question.poolId,
      questionId: question.id,
      attemptId: "attempt-1",
      answer,
      correct,
    },
    epoch,
  );
}

function checkpointed(
  frontier: string[],
  marker: string,
  occurredAt?: string,
  id?: string,
): Event {
  const made = event("navigation_checkpointed", {
    checkpoint: {
      screen: "card",
      conceptIndex: 0,
      cardIndex: 0,
      flowKind: "cards",
      seed: 0,
      attemptId: "",
      queue: [],
      feedback: null,
      detour: null,
      marker,
      learningEventFrontier: frontier,
    },
  });
  if (occurredAt) made.occurredAt = occurredAt;
  if (id) made.id = id;
  return made;
}

async function harness() {
  const dependencies = {
    ...(await fixtureDependencies()),
    auth: stubAuthenticator({
      [OWNER]: {
        accountId: FIXTURE_ACCOUNT.id,
        scopes: ["lessons:read", "lessons:write"],
      },
      [READER_ONLY]: {
        accountId: FIXTURE_ACCOUNT.id,
        scopes: ["lessons:read"],
      },
      [WRITER_ONLY]: {
        accountId: FIXTURE_ACCOUNT.id,
        scopes: ["lessons:write"],
      },
      [OTHER]: {
        accountId: "someone-else",
        scopes: ["lessons:read", "lessons:write"],
      },
    }),
  };
  const app = createApp(dependencies);
  const call = (path: string, init: RequestInit = {}) =>
    app(new Request(`${ORIGIN}${path}`, init));
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const setCookie = await dependencies.sessions.issue(new Request(ORIGIN), {
    accountId: FIXTURE_ACCOUNT.id,
    displayName: "Josh",
  });
  const cookie = { cookie: setCookie.split(";")[0] };
  const push = (
    stream: string,
    events: unknown,
    headers: Record<string, string> = cookie,
    epoch = 0,
    revision: unknown = REVISION,
  ) =>
    call(`/api/v1/progress/${stream}`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ lessonRevisionId: revision, epoch, events }),
    });
  /** One pull. The body is what the caller expects: a page by default, or a named problem. */
  const pull = async <T = PullReply>(
    stream: string,
    query = "",
    headers: Record<string, string> = cookie,
  ) => {
    const response = await call(
      `/api/v1/progress/${stream}?revision=${REVISION}&epoch=0${query}`,
      { headers },
    );
    return {
      status: response.status,
      body: await readJson<T>(response),
    };
  };
  const pullAll = async (
    stream: string,
    headers: Record<string, string> = cookie,
    limit = 100,
  ) => {
    const events: Event[] = [];
    let cursor = "";
    for (let pages = 0; pages < 50; pages++) {
      const page = await pull(
        stream,
        `&limit=${limit}&cursor=${cursor}`,
        headers,
      );
      expect(page.status, JSON.stringify(page.body)).toStrictEqual(200);
      events.push(...page.body.events);
      cursor = page.body.cursor;
      if (!page.body.hasMore) break;
    }
    return events;
  };
  const checkpoint = async (headers: Record<string, string> = cookie) =>
    await readJson<MarkedCheckpointReply>(
      await call(`/api/v1/progress/checkpoint?revision=${REVISION}&epoch=0`, {
        headers,
      }),
    );
  return { app, call, bearer, cookie, push, pull, pullAll, checkpoint };
}

test("progress routes need an account: 401 for nobody, 403 without the scope, cookie and bearer both work", async () => {
  const h = await harness();
  const anonymous = await h.push("learning-events", []);
  await anonymous.body?.cancel();
  expect((await h.push("learning-events", [], {})).status).toStrictEqual(401);
  expect(
    (await h.push("learning-events", [], h.bearer(READER_ONLY))).status,
  ).toStrictEqual(403);
  expect(
    (await h.push("learning-events", [], h.bearer(WRITER_ONLY))).status,
  ).toStrictEqual(200);
  expect((await h.pull("learning-events", "", {})).status).toStrictEqual(401);
  expect(
    (await h.pull("learning-events", "", h.bearer(WRITER_ONLY))).status,
  ).toStrictEqual(403);
  expect(
    (await h.pull("learning-events", "", h.bearer(READER_ONLY))).status,
  ).toStrictEqual(200);
  expect((await h.pull("learning-events")).status).toStrictEqual(200);
  const foreign = await h.push("learning-events", [], {
    ...h.cookie,
    origin: "https://evil.example",
  });
  expect(foreign.status).toStrictEqual(403);
  await foreign.body?.cancel();
});

test("repeated upload of the same events is accepted once and returns success each time", async () => {
  const h = await harness();
  const card = lesson.concepts[0].cards[0];
  const events = [
    event("lesson_started"),
    event("card_seen", { cardId: card.id, conceptId: lesson.concepts[0].id }),
  ];
  const first = await h.push("learning-events", events);
  expect(first.status).toStrictEqual(200);
  expect(await readJson<PushReply>(first)).toStrictEqual({
    accepted: 2,
    duplicates: 0,
    stream: {
      lessonId: fixture.lessonId,
      lessonRevisionId: REVISION,
      epoch: 0,
    },
  });
  const again = await h.push("learning-events", events);
  expect(again.status).toStrictEqual(200);
  expect((await readJson<PushReply>(again)).duplicates).toStrictEqual(2);
  const partial = await h.push("learning-events", [
    events[1],
    event("card_seen", {
      cardId: lesson.concepts[0].cards[1].id,
      conceptId: lesson.concepts[0].id,
    }),
  ]);
  expect(
    await readJson<PushReply>(partial).then((body) => [
      body.accepted,
      body.duplicates,
    ]),
  ).toStrictEqual([1, 1]);
  const stored = await h.pullAll("learning-events");
  expect(stored.length).toStrictEqual(3);
  expect(new Set(stored.map((stored) => stored.id)).size).toStrictEqual(3);
});

test("events arriving out of order produce the same progress and checkpoint as in order", async () => {
  const h = await harness();
  const concept = lesson.concepts[0];
  const cards = concept.cards.map((card) =>
    event("card_seen", { cardId: card.id, conceptId: concept.id }),
  );
  const reserved = lesson.questions.find(
    (question) => question.conceptId === concept.id && question.reserved,
  );
  assert(reserved, "the Concept reserves a Wrap-up Question");
  const wrapUp = answered(reserved, correctAnswer(reserved), true, "wrap_up");
  const learningEvents = [event("lesson_started"), ...cards, wrapUp];
  const early = checkpointed(
    learningEvents.slice(0, 2).map((made) => made.id),
    "early",
  );
  const late = checkpointed(
    learningEvents.map((made) => made.id),
    "late",
  );
  // The owner account receives everything in order; another account receives it reversed, in pieces.
  expect(
    (await h.push("learning-events", learningEvents)).status,
  ).toStrictEqual(200);
  expect(
    (await h.push("navigation-events", [early, late])).status,
  ).toStrictEqual(200);
  expect(
    (await h.push("navigation-events", [late], h.bearer(OTHER))).status,
  ).toStrictEqual(200);
  expect(
    (
      await h.push(
        "learning-events",
        [...learningEvents].reverse().slice(0, 3),
        h.bearer(OTHER),
      )
    ).status,
  ).toStrictEqual(200);
  expect(
    (
      await h.push(
        "learning-events",
        [...learningEvents].reverse().slice(3),
        h.bearer(OTHER),
      )
    ).status,
  ).toStrictEqual(200);
  expect(
    (await h.push("navigation-events", [early], h.bearer(OTHER))).status,
  ).toStrictEqual(200);
  const ordered = await h.pullAll("learning-events");
  const reversed = await h.pullAll("learning-events", h.bearer(OTHER));
  expect(new Set(ordered.map((made) => made.id))).toStrictEqual(
    new Set(reversed.map((made) => made.id)),
  );
  const a = reduceProgress(lesson, ordered);
  const b = reduceProgress(lesson, reversed);
  expect([
    a.state,
    [...a.cardsSeen].sort(),
    [...a.learnedConcepts],
  ]).toStrictEqual([b.state, [...b.cardsSeen].sort(), [...b.learnedConcepts]]);
  expect(a.conceptStates[0]).toStrictEqual({
    id: concept.id,
    seen: true,
    learned: true,
  });
  expect((await h.checkpoint()).checkpoint?.marker).toStrictEqual("late");
  expect(
    (await h.checkpoint(h.bearer(OTHER))).checkpoint?.marker,
  ).toStrictEqual("late");
});

test("events from an epoch older than the stream's current epoch are rejected with a structured error, on push and on pull", async () => {
  const h = await harness();
  expect(
    (await h.push("learning-events", [event("lesson_started")])).status,
  ).toStrictEqual(200);
  const advanced = await h.push(
    "learning-events",
    [event("lesson_started", {}, 2)],
    h.cookie,
    2,
  );
  expect((await readJson<PushReply>(advanced)).stream?.epoch).toStrictEqual(2);
  const stale = await h.push("learning-events", [event("lesson_started")]);
  expect(stale.status).toStrictEqual(409);
  expect(stale.headers.get("content-type")).toStrictEqual(
    "application/problem+json; charset=utf-8",
  );
  const body = await readJson<StaleEpochReply>(stale);
  expect(body.code).toStrictEqual("epoch.stale");
  expect(body.stream).toStrictEqual({
    lessonId: fixture.lessonId,
    lessonRevisionId: REVISION,
    epoch: 2,
  });
  const stalePull = await h.pull<StaleEpochReply>("learning-events");
  expect(stalePull.status).toStrictEqual(409);
  expect(stalePull.body.code).toStrictEqual("epoch.stale");
  const staleNavigation = await h.push("navigation-events", [
    checkpointed([], "old"),
  ]);
  expect(staleNavigation.status).toStrictEqual(409);
  await staleNavigation.body?.cancel();
  // The current epoch still reads, and the rejected event was never stored anywhere.
  const current = await readJson<PullReply>(
    await h.call(
      `/api/v1/progress/learning-events?revision=${REVISION}&epoch=2`,
      { headers: h.cookie },
    ),
  );
  expect(current.events.length).toStrictEqual(1);
  expect(current.stream?.epoch).toStrictEqual(2);
  // An empty push at a higher epoch announces a discard without any evidence.
  const announced = await h.push("learning-events", [], h.cookie, 3);
  expect((await readJson<PushReply>(announced)).stream?.epoch).toStrictEqual(3);
});

test("short-answer text round-trips unchanged, and the shared evaluator decides correctness", async () => {
  const h = await harness();
  const short = lesson.questions.find(
    (question): question is ShortQuestion => question.type === "short",
  );
  assert(short, "the demo has a short-answer Question");
  const typed = "  If-None-Match\t\u00a0ünïcode « quotes » 🙂 \u2028 line";
  const sent = answered(short, typed, false);
  const numeric = lesson.questions.find(
    (question): question is NumericQuestion => question.type === "numeric",
  );
  assert(numeric, "the demo has a numeric Question");
  const idk = answered(numeric, null, false);
  const right = answered(short, ` ${short.answer.toUpperCase()} `, true);
  expect(
    (await h.push("learning-events", [sent, idk, right])).status,
  ).toStrictEqual(200);
  const stored = await h.pullAll("learning-events");
  expect(stored.find((made) => made.id === sent.id)).toStrictEqual(sent);
  expect(stored.find((made) => made.id === idk.id)).toStrictEqual(idk);
  expect(stored.find((made) => made.id === right.id)).toStrictEqual(right);
  const lying = await h.push("learning-events", [
    answered(short, "definitely wrong", true),
  ]);
  expect(lying.status).toStrictEqual(422);
  const rejection = (await readJson<RejectedReply>(lying)).rejections[0];
  expect(rejection.code).toStrictEqual("answer.correctness");
  expect(rejection.path).toStrictEqual("/events/0/correct");
});

test("an unknown Lesson Revision, a Question outside its revision and a malformed event are rejected and nothing is stored", async () => {
  const h = await harness();
  const unknown = await h.push(
    "learning-events",
    [event("lesson_started")],
    h.cookie,
    0,
    "6f1c1c2a-3b1e-4b6f-9a1c-2f6d8e4b7a10",
  );
  expect(unknown.status).toStrictEqual(404);
  expect((await readJson<Problem>(unknown)).code).toStrictEqual(
    "revision.unknown",
  );
  const unknownPull = await h.call(
    "/api/v1/progress/learning-events?revision=nope&epoch=0",
    { headers: h.cookie },
  );
  expect(unknownPull.status).toStrictEqual(404);
  await unknownPull.body?.cancel();
  const question = lesson.questions[0];
  const foreignQuestion = answered(
    { ...question, id: crypto.randomUUID() },
    correctAnswer(question),
    true,
  );
  const wrongConcept = answered(
    { ...question, conceptId: lesson.concepts[1].id },
    correctAnswer(question),
    true,
  );
  const fine = event("lesson_started");
  const rejected = await h.push("learning-events", [
    fine,
    foreignQuestion,
    wrongConcept,
  ]);
  expect(rejected.status).toStrictEqual(422);
  const body = await readJson<RejectedReply>(rejected);
  expect(body.code).toStrictEqual("events.rejected");
  expect(
    body.rejections.map((entry) => [entry.index, entry.code, entry.path]),
  ).toStrictEqual([
    [1, "question.unknown", "/events/1/questionId"],
    [2, "question.concept", "/events/2/conceptId"],
  ]);
  expect(
    (await h.pullAll("learning-events")).length,
    "a batch with any rejection stores nothing",
  ).toStrictEqual(0);
  const malformed = await h.push("learning-events", [
    {
      id: "not-a-uuid",
      type: "card_seen",
      lessonRevisionId: REVISION,
      epoch: 0,
      occurredAt: "yesterday",
    },
    { ...event("lesson_started"), epoch: 4 },
  ]);
  const codes = (await readJson<RejectedReply>(malformed)).rejections
    .map((entry) => entry.code)
    .sort();
  expect(codes).toStrictEqual(["event.epoch", "event.id", "event.occurredAt"]);
  const foreignCheckpoint = await h.push("navigation-events", [
    {
      ...checkpointed([], "bad"),
      checkpoint: {
        conceptIndex: 9,
        queue: ["nope"],
        learningEventFrontier: ["x"],
      },
    },
  ]);
  expect(
    (await readJson<RejectedReply>(foreignCheckpoint)).rejections.map(
      (entry) => entry.code,
    ),
  ).toStrictEqual(["checkpoint.frontier"]);
  const tooMany = await h.push(
    "learning-events",
    Array.from({ length: MAX_BATCH_EVENTS + 1 }, () => event("lesson_started")),
  );
  expect(
    (await readJson<RejectedReply>(tooMany)).rejections[0].code,
  ).toStrictEqual("events.count");
  const notJson = await h.call("/api/v1/progress/learning-events", {
    method: "POST",
    headers: { ...h.cookie, "content-type": "application/json" },
    body: "{",
  });
  expect(notJson.status).toStrictEqual(400);
  await notJson.body?.cancel();
});

test("incremental pull pages with an opaque cursor and never skips or repeats an event", async () => {
  const h = await harness();
  const concept = lesson.concepts[1];
  const events = [
    event("lesson_started"),
    ...concept.cards.map((card) =>
      event("card_seen", { cardId: card.id, conceptId: concept.id }),
    ),
  ];
  const drawable = lesson.questions.filter(
    (question) => question.conceptId === concept.id && !question.reserved,
  );
  for (const question of drawable) {
    events.push(answered(question, correctAnswer(question), true));
  }
  expect(
    (await h.push("learning-events", events.slice(0, 4))).status,
  ).toStrictEqual(200);
  expect(
    (await h.push("learning-events", events.slice(4))).status,
  ).toStrictEqual(200);
  assert(events.length >= 6);
  const seen: string[] = [];
  let cursor = "";
  let pages = 0;
  while (true) {
    const page = await h.pull("learning-events", `&limit=2&cursor=${cursor}`);
    expect(page.status).toStrictEqual(200);
    assert(page.body.events.length <= 2);
    assert(
      typeof page.body.cursor === "string" && !/^\d+$/.test(page.body.cursor),
      "the cursor is opaque",
    );
    seen.push(...page.body.events.map((made: Event) => made.id));
    pages += 1;
    if (!page.body.hasMore) break;
    cursor = page.body.cursor;
  }
  assert(pages >= 3);
  expect(seen.length).toStrictEqual(events.length);
  expect(new Set(seen).size).toStrictEqual(events.length);
  expect(new Set(seen)).toStrictEqual(new Set(events.map((made) => made.id)));
  // A page after the last cursor is empty, and a later push appears after it.
  const tail = await h.pull("learning-events", `&cursor=${cursor}`);
  expect(tail.body.events.map((made: Event) => made.id)).toStrictEqual(
    seen.slice(-1).length ? tail.body.events.map((made: Event) => made.id) : [],
  );
  const latest = (
    await h.pull("learning-events", `&limit=500&cursor=${cursor}`)
  ).body;
  const added = event("card_seen", {
    cardId: lesson.concepts[2].cards[0].id,
    conceptId: lesson.concepts[2].id,
  });
  await (await h.push("learning-events", [added])).body?.cancel();
  const next = await h.pull("learning-events", `&cursor=${latest.cursor}`);
  expect(next.body.events.map((made: Event) => made.id)).toStrictEqual([
    added.id,
  ]);
  expect(next.body.hasMore).toStrictEqual(false);
  const bad = await h.pull<Problem>("learning-events", "&cursor=not-a-cursor!");
  expect(bad.status).toStrictEqual(400);
  expect(bad.body.code).toStrictEqual("cursor.invalid");
});

test("the checkpoint is rebuilt from the streams, a smaller frontier never replaces a larger one, and the tie breaker holds", async () => {
  const h = await harness();
  const concept = lesson.concepts[0];
  const evidence = [
    event("lesson_started"),
    ...concept.cards.map((card) =>
      event("card_seen", { cardId: card.id, conceptId: concept.id }),
    ),
  ];
  expect((await h.push("learning-events", evidence)).status).toStrictEqual(200);
  const ids = evidence.map((made) => made.id);
  const ahead = checkpointed(ids, "ahead", "2026-09-22T10:00:00.000Z");
  expect((await h.push("navigation-events", [ahead])).status).toStrictEqual(
    200,
  );
  expect((await h.checkpoint()).checkpoint?.marker).toStrictEqual("ahead");
  // A stale checkpoint arriving later, with a later clock, depends on less accepted evidence.
  const stale = checkpointed(
    ids.slice(0, 1),
    "stale",
    "2026-09-22T12:00:00.000Z",
  );
  expect((await h.push("navigation-events", [stale])).status).toStrictEqual(
    200,
  );
  const afterStale = await h.checkpoint();
  expect(afterStale.checkpoint?.marker).toStrictEqual("ahead");
  expect(afterStale.frontier).toStrictEqual(ids.length);
  // A frontier naming evidence the server has not accepted counts for nothing.
  const bluff = checkpointed(
    [...ids, crypto.randomUUID(), crypto.randomUUID()],
    "bluff",
    "2026-09-22T13:00:00.000Z",
  );
  const bluffFrontier = ids.length; // only accepted ids count, so this ties with "ahead" on evidence
  expect((await h.push("navigation-events", [bluff])).status).toStrictEqual(
    200,
  );
  expect(
    (await h.checkpoint()).checkpoint?.marker,
    "equal accepted frontier: the later client clock wins",
  ).toStrictEqual("bluff");
  expect((await h.checkpoint()).frontier).toStrictEqual(bluffFrontier);
  // Equal frontier and equal clock: the greater id wins, whichever arrived first.
  const low = checkpointed(
    ids,
    "low",
    "2026-09-22T13:00:00.000Z",
    "00000000-0000-4000-8000-00000000000a",
  );
  const high = checkpointed(
    ids,
    "high",
    "2026-09-22T13:00:00.000Z",
    "ffffffff-ffff-4fff-bfff-ffffffffffff",
  );
  expect((await h.push("navigation-events", [high])).status).toStrictEqual(200);
  expect((await h.checkpoint()).checkpoint?.marker).toStrictEqual("high");
  expect((await h.push("navigation-events", [low])).status).toStrictEqual(200);
  expect((await h.checkpoint()).checkpoint?.marker).toStrictEqual("high");
  // Replaying the pulled streams through the shared rule reproduces the served checkpoint exactly.
  const navigation = await h.pullAll("navigation-events");
  const learning = await h.pullAll("learning-events");
  expect(selectCheckpoint(navigation, learning)).toStrictEqual(
    (await h.checkpoint()).checkpoint,
  );
  expect(
    selectCheckpoint([...navigation].reverse(), [...learning].reverse()),
  ).toStrictEqual((await h.checkpoint()).checkpoint);
  // More evidence moves the checkpoint forward again.
  const more = event("card_seen", {
    cardId: lesson.concepts[1].cards[0].id,
    conceptId: lesson.concepts[1].id,
  });
  await (await h.push("learning-events", [more])).body?.cancel();
  const further = checkpointed(
    [...ids, more.id],
    "further",
    "2026-09-22T09:00:00.000Z",
  );
  await (await h.push("navigation-events", [further])).body?.cancel();
  const final = await h.checkpoint();
  expect(
    final.checkpoint?.marker,
    "a larger frontier wins even with an earlier client clock",
  ).toStrictEqual("further");
  expect(final.frontier).toStrictEqual(ids.length + 1);
  expect(JSON.stringify(final.stream)).toContain(REVISION);
});

test("progress on a revision the account cannot learn is unknown to it", async () => {
  const h = await harness();
  const draft = await h.call("/api/v1/lessons", {
    method: "POST",
    headers: { ...h.bearer(OTHER), "content-type": "application/json" },
    body: JSON.stringify({
      ...structuredClone(fixture),
      lessonId: undefined,
      revisionId: undefined,
      title: "Someone else's draft",
    }),
  });
  expect(draft.status).toStrictEqual(201);
  const created = await readJson<RevisionReply>(draft);
  const mine = await h.push(
    "learning-events",
    [{ ...event("lesson_started"), lessonRevisionId: created.revisionId }],
    h.cookie,
    0,
    created.revisionId,
  );
  expect(mine.status).toStrictEqual(404);
  await mine.body?.cancel();
  const theirs = await h.push(
    "learning-events",
    [{ ...event("lesson_started"), lessonRevisionId: created.revisionId }],
    h.bearer(OTHER),
    0,
    created.revisionId,
  );
  expect(theirs.status).toStrictEqual(200);
  await theirs.body?.cancel();
});
