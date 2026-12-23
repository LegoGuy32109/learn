// Wrong answers in words: what the learner saw, chose and believed, for the agent that suggests the next
// lesson. Over both storages.
import { describe, expect, test } from "bun:test";
import type { MissesReply } from "../../src/shared/api/v1.d.ts";
import { MAX_MISSES } from "../../src/server/progress/misses.ts";
import {
  agentApp,
  type AgentApp,
  OWNER,
  STORAGES,
  STRANGER,
} from "../support/agent-app.ts";
import { readJson } from "../support/json.ts";

const PATH = "/api/v1/misses";
const DAY = 86_400_000;

type Lesson = Awaited<ReturnType<AgentApp["lesson"]>>;

/** Record an answer the way a phone sends it. */
async function answer(
  app: AgentApp,
  { lessonId, revisionId, content }: Lesson,
  question: Lesson["content"]["questions"][number],
  given: string | number | null,
  correct = false,
) {
  app.clock.now += 1000;
  const id = crypto.randomUUID();
  const scope = { lessonRevisionId: revisionId, epoch: 0 };
  const event = {
    ...scope,
    id,
    type: "question_answered",
    occurredAt: new Date(app.clock.now).toISOString(),
    flowKind: "check",
    conceptId: question.conceptId,
    poolId: question.poolId,
    questionId: question.id,
    attemptId: "one",
    answer: given,
    correct,
  };
  const pushed = await app.dependencies.progress.push(
    OWNER,
    "learning",
    { ...scope, lessonId },
    [event],
    app.clock.now,
  );
  expect(pushed.ok).toBe(true);
  expect(content.questions).toContain(question);
  return id;
}

describe.each(STORAGES)("over %s storage", (storage) => {
  const read = async (
    app: AgentApp,
    headers: Record<string, string>,
    query = `?since=${app.clock.now - 30 * DAY}`,
  ) => {
    const reply = await app.call("GET", `${PATH}${query}`, headers);
    expect(reply.status).toBe(200);
    return (await readJson<MissesReply>(reply)).misses;
  };

  test("a wrong choice comes with its words, the right one and the belief behind it", async () => {
    const app = await agentApp(storage);
    const { headers } = await app.label(OWNER);
    const lesson = await app.lesson(OWNER, "Caches");
    const { questions, concepts } = lesson.content;
    const choice = questions.find(({ type }) => type === "mcq")!;
    const typed = questions.find(({ type }) => type === "short")!;
    const number = questions.find(({ type }) => type === "numeric")!;
    if (choice.type !== "mcq") throw new Error("Not a choice");
    const [concept] = concepts;
    const [wrong, belief] = Object.entries(choice.map)[0];
    const text = (id: string) =>
      concept.options.find((option) => option.id === id)!.text;

    const first = await answer(app, lesson, choice, wrong);
    await answer(app, lesson, typed, "max-age");
    await answer(app, lesson, choice, choice.key, true);
    await answer(app, lesson, number, null);
    const found = await read(app, headers);
    expect(found.map(({ stem }) => stem)).toEqual([
      number.stem,
      typed.stem,
      choice.stem,
    ]);
    expect(found[2]).toEqual({
      answerId: first,
      lessonId: lesson.lessonId,
      lesson: "Caches",
      concept: concept.title,
      questionId: choice.id,
      stem: choice.stem,
      answered: text(wrong),
      right: text(choice.key),
      belief: concept.misconceptions.find(({ id }) => id === belief)!.statement,
      answeredAt: new Date(app.clock.now - 3000).toISOString(),
      laterCorrect: true,
    });
    expect(found[1]).toMatchObject({ answered: "max-age", belief: null });
    expect(found[0]).toMatchObject({
      answered: null,
      right: "180 seconds",
      laterCorrect: false,
    });
    // An answer is evidence for a note.
    const note = await app.call("POST", "/api/v1/memory", headers, {
      kind: "misconception",
      body: "Mixes them up.",
      basis: "shown",
      evidence: [first],
    });
    expect(note.status).toBe(201);
  });

  test("only the account's own answers, of the time that was asked for, and none of a deleted lesson", async () => {
    const app = await agentApp(storage);
    const { headers } = await app.label(OWNER);
    const [kept, deleted] = [
      await app.lesson(OWNER, "Kept"),
      await app.lesson(OWNER, "Deleted"),
    ];
    const [question] = kept.content.questions;
    await answer(app, deleted, deleted.content.questions[0], null);
    await answer(app, kept, question, null);
    expect(await read(app, headers)).toHaveLength(2);
    const path = `/api/v1/lessons/${deleted.lessonId}`;
    expect((await app.call("DELETE", path, headers)).status).toBe(200);
    const left = await read(app, headers);
    expect(left.map(({ lesson }) => lesson)).toEqual(["Kept"]);
    const later = new Date(app.clock.now + 1).toISOString();
    expect(await read(app, headers, `?since=${later}`)).toEqual([]);
    const stranger = (await app.label(STRANGER)).headers;
    expect(await read(app, stranger)).toEqual([]);
    expect((await app.call("GET", PATH)).status).toBe(401);
    const odd = await app.call("GET", `${PATH}?since=soon`, headers);
    expect(odd.status).toBe(422);

    for (let count = 0; count < MAX_MISSES; count += 1) {
      await answer(app, kept, question, null);
    }
    expect(await read(app, headers)).toHaveLength(MAX_MISSES);
  });
});
