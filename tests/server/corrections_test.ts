// A lesson the learner started is corrected: what counts, what comes back, what the agent is told, and
// what undoing it does. Over both storages, through the routes.
import { describe, expect, test } from "bun:test";
import type {
  Problem,
  PullReply,
  PushReply,
  RevisedReply,
  ShelfReply,
} from "../../src/shared/api/v1.d.ts";
import type { StoredRevision } from "../../src/server/repositories/lessons.ts";
import { type AuthoredLesson, authoredLesson } from "../support/demo-lesson.ts";
import {
  agentApp,
  type AgentApp,
  OWNER,
  STORAGES,
  STRANGER,
} from "../support/agent-app.ts";
import { readJson } from "../support/json.ts";

type Headers = Record<string, string>;
const TITLE = "To correct";

/** The lesson as an agent sends it, after a change. */
function draft(change: (lesson: AuthoredLesson) => void = () => {}) {
  const lesson = authoredLesson(TITLE);
  change(lesson);
  return lesson;
}

async function update(
  app: AgentApp,
  headers: Headers,
  { lessonId, revisionId }: { lessonId: string; revisionId: string },
  document: unknown,
) {
  const response = await app.call(
    "POST",
    `/api/v1/lessons/${lessonId}/revisions?base=${revisionId}`,
    headers,
    document,
  );
  expect(response.status).toBe(201);
  return await readJson<RevisedReply>(response);
}

function event(
  revision: { revisionId: string },
  type: string,
  fields: Record<string, unknown> = {},
  epoch = 0,
) {
  return {
    id: crypto.randomUUID(),
    type,
    lessonRevisionId: revision.revisionId,
    epoch,
    occurredAt: new Date(1_766_500_000_000).toISOString(),
    ...fields,
  };
}

const question = (revision: Pick<StoredRevision, "content">, id: string) =>
  revision.content.questions.find((candidate) => candidate.id === id)!;

function answer(
  revision: Pick<StoredRevision, "content" | "revisionId">,
  id: string,
  flowKind = "check",
) {
  const asked = question(revision, id);
  return event(revision, "question_answered", {
    flowKind,
    conceptId: asked.conceptId,
    poolId: asked.poolId,
    questionId: id,
    attemptId: "attempt",
    answer: asked.type === "mcq" ? asked.key : String(asked.answer),
    correct: true,
  });
}

async function push(
  app: AgentApp,
  browser: Headers,
  revision: { revisionId: string },
  events: unknown[],
  epoch = 0,
) {
  const response = await app.call(
    "POST",
    "/api/v1/progress/learning-events",
    browser,
    { lessonRevisionId: revision.revisionId, epoch, events },
  );
  expect(response.status).toBe(200);
  return await readJson<PushReply>(response);
}

const shelf = async (app: AgentApp, browser: Headers) =>
  await readJson<ShelfReply>(await app.call("GET", "/api/v1/shelf", browser));

const progress = async (app: AgentApp, browser: Headers) =>
  (await shelf(app, browser)).lessons[0].progress;

/** The first Concept read and learned, with its Question answered in the Check too. */
async function learned(app: AgentApp, browser: Headers) {
  const first = await app.lesson(OWNER, TITLE);
  const [concept] = first.content.concepts;
  const pool = first.content.questions.filter(
    ({ conceptId }) => conceptId === concept.id,
  );
  const asked = pool.find(({ reserved }) => !reserved)!;
  const kept = pool.find(({ reserved }) => reserved)!;
  await push(app, browser, first, [
    event(first, "lesson_started"),
    ...concept.cards.map(({ id }) =>
      event(first, "card_seen", { cardId: id, conceptId: concept.id }),
    ),
    answer(first, asked.id),
    answer(first, kept.id, "wrap_up"),
  ]);
  return { first, concept, asked, kept };
}

describe.each(STORAGES)("over %s storage", (storage) => {
  test("a corrected Card keeps the progress and moves the learner to the newest revision", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent } = await app.label(OWNER);
    const { first, concept } = await learned(app, browser);
    const before = await progress(app, browser);
    expect(before).toMatchObject({
      revisionId: first.revisionId,
      started: true,
      cardsSeen: concept.cards.length,
      conceptsLearned: 1,
      toRedo: 0,
    });

    const second = await update(
      app,
      agent,
      first,
      draft((lesson) => {
        lesson.title = "Corrected";
        lesson.concepts[0].cards[0].body[0] += " Fixed.";
      }),
    );
    expect(second.agent).toBe("tester");
    expect(second.effect).toEqual({ applies: true, corrected: 1, redo: [] });
    expect(await progress(app, browser)).toEqual({
      ...before!,
      revisionId: second.revisionId,
    });

    // Read again in the new wording, on the new revision: nothing is counted twice.
    const [card] = concept.cards;
    await push(app, browser, second, [
      event(second, "card_seen", { cardId: card.id, conceptId: concept.id }),
    ]);
    expect(await progress(app, browser)).toMatchObject({
      cardsSeen: concept.cards.length,
      conceptsLearned: 1,
    });
    const stored = await app.call(
      "GET",
      `/api/v1/lessons/${first.lessonId}/revisions/${second.revisionId}`,
      browser,
    );
    expect((await readJson<StoredRevision>(stored)).agent).toBe("tester");
  });

  test("a rewritten Question brings its Concept back, redoing it counts, and an undo gives back what was", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent } = await app.label(OWNER);
    const { first, concept, asked, kept } = await learned(app, browser);
    const before = await progress(app, browser);
    const second = await update(
      app,
      agent,
      first,
      draft((lesson) => {
        lesson.questions.find(({ id }) => id === asked.id)!.stem += " Exactly?";
      }),
    );
    expect(second.effect).toEqual({
      applies: true,
      corrected: 0,
      redo: [concept.title],
    });
    const back = {
      revisionId: second.revisionId,
      cardsSeen: concept.cards.length,
      conceptsLearned: 0,
      toRedo: 1,
    };
    expect(await progress(app, browser)).toMatchObject(back);

    // A phone that was offline still answers on the old revision. That changes nothing.
    await push(app, browser, first, [answer(first, asked.id)]);
    expect(await progress(app, browser)).toMatchObject(back);

    await push(app, browser, second, [
      answer(second, asked.id),
      answer(second, kept.id, "wrap_up"),
    ]);
    expect(await progress(app, browser)).toMatchObject({
      conceptsLearned: 1,
      toRedo: 0,
    });

    const undone = await update(app, agent, second, draft());
    expect(undone.revisionNumber).toBe(3);
    expect(undone.effect).toEqual({ applies: true, corrected: 0, redo: [] });
    const { lastActivityAt: _at, ...counts } = before!;
    expect(await progress(app, browser)).toMatchObject({
      ...counts,
      revisionId: undone.revisionId,
    });
  });

  test("a revision without a Concept the learner started leaves them where they are", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent } = await app.label(OWNER);
    const { first } = await learned(app, browser);
    const before = await progress(app, browser);
    const renamed = draft((lesson) => {
      const text = JSON.stringify(lesson);
      const { id } = lesson.concepts[0];
      Object.assign(
        lesson,
        JSON.parse(text.replaceAll(`"${id}"`, `"${crypto.randomUUID()}"`)),
      );
    });
    const second = await update(app, agent, first, renamed);
    expect(second.effect).toEqual({ applies: false, corrected: 0, redo: [] });
    expect(await progress(app, browser)).toEqual(before!);
  });

  test("a lesson that was not started takes any revision, also after a discard", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent } = await app.label(OWNER);
    const { first, asked } = await learned(app, browser);
    await push(app, browser, first, [], 1);
    const second = await update(
      app,
      agent,
      first,
      draft((lesson) => {
        lesson.questions.find(({ id }) => id === asked.id)!.stem += " Exactly?";
      }),
    );
    expect(second.effect).toEqual({ applies: true, corrected: 0, redo: [] });
    expect(await progress(app, browser)).toMatchObject({
      revisionId: second.revisionId,
      epoch: 1,
      started: false,
      toRedo: 0,
    });
  });

  test("a pull by lesson returns the events of every revision, in pages, and only the account's", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const { headers: agent } = await app.label(OWNER);
    const { first, asked } = await learned(app, browser);
    const second = await update(
      app,
      agent,
      first,
      draft((lesson) => {
        lesson.title = "Corrected";
      }),
    );
    await push(app, browser, second, [answer(second, asked.id)]);
    const path = "/api/v1/progress/learning-events";
    const pull = async (query: string) =>
      await readJson<PullReply>(
        await app.call("GET", `${path}?${query}`, browser),
      );
    const all = await pull(`lesson=${first.lessonId}&epoch=0`);
    const one = await pull(`revision=${first.revisionId}&epoch=0`);
    expect(all.events).toHaveLength(one.events.length + 1);
    expect(all.events.at(-1)!.lessonRevisionId).toBe(second.revisionId);
    expect(all.stream?.lessonId).toBe(first.lessonId);
    expect(all.newestRevisionId).toBe(second.revisionId);
    expect(one.newestRevisionId).toBeUndefined();
    const paged: unknown[] = [];
    let cursor = "";
    for (let more = true; more;) {
      const page = await pull(
        `lesson=${first.lessonId}&epoch=0&limit=2&cursor=${cursor}`,
      );
      paged.push(...page.events);
      ({ cursor, hasMore: more } = page);
    }
    expect(paged).toEqual(all.events);

    const foreign = await app.call(
      "GET",
      `${path}?lesson=${first.lessonId}&epoch=0`,
      await app.cookie(STRANGER),
    );
    expect(foreign.status).toBe(404);
    expect((await readJson<Problem>(foreign)).code).toBe("revision.unknown");
    await push(app, browser, second, [], 1);
    const stale = await app.call(
      "GET",
      `${path}?lesson=${first.lessonId}&epoch=0`,
      browser,
    );
    expect(stale.status).toBe(409);
  });

  test("another account's events on its own lesson never reach this one's counts", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    await learned(app, browser);
    const theirs = await app.lesson(STRANGER, TITLE);
    const other = await app.cookie(STRANGER);
    expect(await progress(app, other)).toBeNull();
    await push(app, other, theirs, [event(theirs, "lesson_started")]);
    expect(await progress(app, other)).toMatchObject({
      revisionId: theirs.revisionId,
      started: true,
      cardsSeen: 0,
    });
    expect(await progress(app, browser)).toMatchObject({ conceptsLearned: 1 });
  });
});
