// What one account can store: only the fields of an event, a number of events, and a size for lessons
// and for progress. Over both storages.
import { describe, expect, test } from "bun:test";
import { resolveLesson } from "../../src/shared/authoring/resolver.js";
import {
  MAX_ANSWER,
  MAX_BATCH_EVENTS,
  MAX_POSITION,
} from "../../src/server/progress/validation.ts";
import { MAX_LESSON_STORAGE } from "../../src/server/repositories/lessons.ts";
import {
  MAX_LESSON_EVENTS,
  MAX_PROGRESS_BYTES,
} from "../../src/server/repositories/progress.ts";
import type {
  Problem,
  PullReply,
  PushReply,
  RejectedReply,
} from "../../src/shared/api/v1.d.ts";
import type { StoredRevision } from "../../src/server/repositories/lessons.ts";
import {
  agentApp,
  type AgentApp,
  OWNER,
  STORAGES,
  STRANGER,
} from "../support/agent-app.ts";
import { authoredLesson } from "../support/demo-lesson.ts";
import { readJson } from "../support/json.ts";

type Coded = Problem & { code: string };

const made = (lesson: StoredRevision, type: string, data: object = {}) => ({
  id: crypto.randomUUID(),
  type,
  lessonRevisionId: lesson.revisionId,
  epoch: 0,
  occurredAt: "2026-12-23T12:00:00.000Z",
  ...data,
});

async function push(
  app: AgentApp,
  account: string,
  lesson: StoredRevision,
  events: object[],
  stream = "learning-events",
) {
  return await app.call(
    "POST",
    `/api/v1/progress/${stream}`,
    await app.cookie(account),
    { lessonRevisionId: lesson.revisionId, epoch: 0, events },
  );
}

const pulled = async (
  app: AgentApp,
  lesson: StoredRevision,
  stream = "learning-events",
) =>
  (
    await readJson<PullReply>(
      await app.call(
        "GET",
        `/api/v1/progress/${stream}?revision=${lesson.revisionId}&epoch=0`,
        await app.cookie(OWNER),
      ),
    )
  ).events;

/** A position in the lesson, as the browser saves it. */
const position = {
  screen: "card",
  conceptIndex: 0,
  cardIndex: 0,
  flowKind: "cards",
  seed: 0,
  attemptId: "",
  queue: [],
  feedback: null,
  detour: null,
  learningEventFrontier: [],
};

describe.each(STORAGES)("over %s storage", (storage) => {
  test("only the fields of an event are stored", async () => {
    const app = await agentApp(storage);
    const lesson = await app.lesson(OWNER, "Fields");
    const started = made(lesson, "lesson_started");
    const card = lesson.content.concepts[0];
    const seen = made(lesson, "card_seen", {
      conceptId: card.id,
      cardId: card.cards[0].id,
    });
    const reply = await push(app, OWNER, lesson, [
      { ...started, note: "x".repeat(5000), conceptId: "not for this type" },
      { ...seen, more: { nested: true } },
    ]);
    expect(reply.status).toBe(200);
    expect(await pulled(app, lesson)).toEqual([started, seen]);

    const saved = made(lesson, "navigation_checkpointed", {
      checkpoint: position,
    });
    const stream = "navigation-events";
    const other = { ...saved, checkpoint: { ...position, note: "x" } };
    expect((await push(app, OWNER, lesson, [other], stream)).status).toBe(200);
    expect(await pulled(app, lesson, stream)).toEqual([saved]);
  });

  test("a long answer, a long time and a long position are refused", async () => {
    const app = await agentApp(storage);
    const lesson = await app.lesson(OWNER, "Lengths");
    const question = lesson.content.questions.find(
      ({ type }) => type === "short",
    )!;
    const answered = (answer: string) =>
      made(lesson, "question_answered", {
        flowKind: "check",
        conceptId: question.conceptId,
        poolId: question.poolId,
        questionId: question.id,
        attemptId: "one",
        answer,
        correct: false,
      });
    const code = async (event: object, stream?: string) => {
      const reply = await push(app, OWNER, lesson, [event], stream);
      if (reply.ok) return "stored";
      const { rejections } = await readJson<RejectedReply>(reply);
      return rejections[0].code;
    };
    expect(await code(answered("x".repeat(MAX_ANSWER)))).toBe("stored");
    expect(await code(answered("x".repeat(MAX_ANSWER + 1)))).toBe(
      "answer.value",
    );
    expect(await code({ ...answered("x"), attemptId: "x".repeat(101) })).toBe(
      "answer.attemptId",
    );
    expect(
      await code(
        made(lesson, "lesson_started", {
          occurredAt: `2026-12-23T12:00:00.000Z${" ".repeat(100)}`,
        }),
      ),
    ).toBe("event.occurredAt");
    expect(
      await code(
        made(lesson, "navigation_checkpointed", {
          checkpoint: { ...position, screen: "x".repeat(MAX_POSITION) },
        }),
        "navigation-events",
      ),
    ).toBe("checkpoint.size");
  });

  test("a lesson takes a number of events, and sending one again takes no more room", async () => {
    const app = await agentApp(storage);
    const lesson = await app.lesson(OWNER, "Many events");
    const batch = () =>
      Array.from({ length: MAX_BATCH_EVENTS }, () =>
        made(lesson, "lesson_started"),
      );
    const again = batch();
    for (let n = 0; n < 5; n += 1) {
      expect((await push(app, OWNER, lesson, again)).status).toBe(200);
    }
    for (let n = 1; n < MAX_LESSON_EVENTS / MAX_BATCH_EVENTS; n += 1) {
      const { accepted } = await readJson<PushReply>(
        await push(app, OWNER, lesson, batch()),
      );
      expect(accepted).toBe(MAX_BATCH_EVENTS);
    }
    const late = made(lesson, "lesson_started");
    const full = await push(app, OWNER, lesson, [late]);
    expect(full.status).toBe(409);
    expect((await readJson<Coded>(full)).code).toBe("progress.full");
    expect(await pulled(app, lesson)).not.toContainEqual(late);

    // Another lesson and another account go on.
    const second = await app.lesson(OWNER, "Another");
    const theirs = await app.lesson(STRANGER, "Theirs");
    const fine = [made(second, "lesson_started")];
    expect((await push(app, OWNER, second, fine)).status).toBe(200);
    expect(
      (await push(app, STRANGER, theirs, [made(theirs, "lesson_started")]))
        .status,
    ).toBe(200);
  });

  test("an account's progress stops at a size, over all its lessons", async () => {
    const app = await agentApp(storage);
    const lessons = [];
    for (let n = 0; n < 4; n += 1) {
      lessons.push(await app.lesson(OWNER, `Large ${n}`));
    }
    const frontier = Array.from({ length: 10_000 }, () => crypto.randomUUID());
    let stored = 0;
    let status = 200;
    for (let n = 0; status === 200 && n < 200; n += 1) {
      const lesson = lessons[n % lessons.length];
      const events = [1, 2].map(() =>
        made(lesson, "navigation_checkpointed", {
          checkpoint: { ...position, learningEventFrontier: frontier },
        }),
      );
      const reply = await push(app, OWNER, lesson, events, "navigation-events");
      status = reply.status;
      if (reply.ok) stored += JSON.stringify(events).length;
    }
    expect(status).toBe(409);
    expect(stored).toBeLessThan(MAX_PROGRESS_BYTES * 1.05);
    expect(stored).toBeGreaterThan(MAX_PROGRESS_BYTES * 0.9);
  });

  test("an account's lessons stop at a size, with their revisions", async () => {
    const app = await agentApp(storage);
    const { lessons } = app.dependencies;
    const large = async (n: number) => {
      const document = authoredLesson("Large");
      document.assumedKnowledge = `${n} ${"y".repeat(400_000)}`;
      const resolved = await resolveLesson(document);
      expect(resolved.valid).toBe(true);
      return resolved as Parameters<typeof lessons.createLesson>[1];
    };
    const first = await lessons.createLesson(OWNER, await large(0));
    let base = first.revisionId;
    let size = 1;
    const more = async () => {
      const next = await lessons.createRevision(
        OWNER,
        first.lessonId,
        await large(size),
        base,
      );
      base = next.revisionId;
      size += 1;
    };
    let refused: unknown = null;
    while (!refused && size < 100) {
      await more().catch((error: unknown) => (refused = error));
    }
    expect(refused).toMatchObject({ name: "LessonsFullError" });
    // The text is stored in the document and in a column of its own.
    expect(size * 800_000).toBeLessThan(MAX_LESSON_STORAGE * 1.05);
    expect(size * 800_000).toBeGreaterThan(MAX_LESSON_STORAGE * 0.9);

    const { headers } = await app.label(OWNER);
    const document = authoredLesson("One more");
    document.assumedKnowledge = "y".repeat(400_000);
    const reply = await app.call("POST", "/api/v1/lessons", headers, document);
    expect(reply.status).toBe(409);
    expect((await readJson<Coded>(reply)).code).toBe("lessons.full");
    // The refused lesson leaves nothing on the shelf, and nothing changed for others.
    expect(await lessons.shelf(OWNER)).toHaveLength(1);
    expect(
      (await lessons.createLesson(STRANGER, await large(0))).revisionNumber,
    ).toBe(1);
  });
});

test("the migration counts what is stored as a push does", async () => {
  const app = await agentApp("sql");
  const lesson = await app.lesson(OWNER, "Counted");
  const later = await app.lesson(OWNER, "Not started");
  await push(app, OWNER, lesson, [
    made(lesson, "lesson_started"),
    made(lesson, "lesson_started"),
  ]);
  await push(
    app,
    OWNER,
    lesson,
    [made(lesson, "navigation_checkpointed", { checkpoint: position })],
    "navigation-events",
  );
  await push(app, OWNER, later, []);
  const counts = async () =>
    (
      await app.db!.execute(
        "SELECT lesson_id, stored_events, stored_bytes FROM progress_streams ORDER BY lesson_id",
      )
    ).rows;
  const before = await counts();
  expect(before.map((row) => row.stored_events).sort()).toEqual([0, 3]);
  await app.db!.execute(
    "UPDATE progress_streams SET stored_events = 0, stored_bytes = 0",
  );
  const sql = await Bun.file(
    new URL("../../migrations/012_storage_and_sign_ups.sql", import.meta.url),
  ).text();
  await app.db!.execute(sql.match(/^UPDATE progress_streams[^;]+;/m)![0]);
  expect(await counts()).toEqual(before);
});
