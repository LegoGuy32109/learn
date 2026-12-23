import { expect, test } from "bun:test";
import { resolveLesson } from "../../src/shared/authoring/resolver.js";
import {
  apply,
  escapeRefused,
  plan,
  restore,
} from "../../src/server/escape-stored-markup.ts";
import {
  type ResolvedLesson,
  TursoLessonRepository,
} from "../../src/server/repositories/lessons.ts";
import { TursoProgressRepository } from "../../src/server/repositories/progress.ts";
import { authoredLesson } from "../support/demo-lesson.ts";
import { sqliteClient } from "../support/sqlite-client.ts";

test("only the < that starts a refused tag changes", () => {
  expect(escapeRefused("<code>Rc<RefCell<T>></code> and <em>x</em>")).toBe(
    "<code>Rc&lt;RefCell&lt;T>></code> and <em>x</em>",
  );
  expect(escapeRefused("Result<T, E> where 1 < 2 &lt;U&gt;")).toBe(
    "Result&lt;T, E> where 1 < 2 &lt;U&gt;",
  );
  const long = `a <T${"x".repeat(80)}> b`;
  expect(escapeRefused(long)).toBe(long.replace("<", "&lt;"));
});

test("the repair keeps every ID, the progress and the other lessons, and can be put back", async () => {
  const db = await sqliteClient();
  await db.execute(
    "INSERT INTO accounts(id, display_name, created_at) VALUES ('a', 'A', 1)",
  );
  const lessons = new TursoLessonRepository(db);
  const resolved = async (title: string) =>
    (await resolveLesson(authoredLesson(title))) as ResolvedLesson;
  await lessons.createLesson("a", await resolved("Clean"));
  // As the database held it: valid by the old resolver, refused by the new one.
  const old = await resolved("Rust");
  old.fingerprint = "sha256:old";
  old.normalizedLesson.concepts[0].cards[0].body[0] +=
    " It returns <code>Result<T, E></code>.";
  const mcq = old.normalizedLesson.questions.find((q) => q.type === "mcq");
  if (mcq?.type !== "mcq") throw new Error("no MCQ");
  mcq.feedback[mcq.key] += " So Arc<Task> it is.";
  const stored = await lessons.createLesson("a", old);
  const progress = new TursoProgressRepository(db);
  await progress.push(
    "a",
    "learning",
    {
      lessonId: stored.lessonId,
      lessonRevisionId: stored.revisionId,
      epoch: 0,
    },
    [
      {
        id: crypto.randomUUID(),
        type: "lesson_started",
        lessonRevisionId: stored.revisionId,
        epoch: 0,
        occurredAt: new Date().toISOString(),
      },
    ],
    1,
  );
  const everything = async () =>
    JSON.stringify([
      (await db.execute("SELECT * FROM lesson_revisions ORDER BY id")).rows,
      (await db.execute("SELECT * FROM lesson_sources ORDER BY id")).rows,
    ]);
  const before = await everything();

  const repairs = await plan(db);
  expect(repairs.map(({ title, texts }) => [title, texts])).toEqual([
    ["Rust", 2],
  ]);
  expect(await everything()).toBe(before);
  await apply(db, repairs);
  expect(await plan(db)).toEqual([]);

  const now = await lessons.latestRevision("a", stored.lessonId);
  expect(now?.revisionId).toBe(stored.revisionId);
  expect(now?.revisionNumber).toBe(1);
  expect(JSON.stringify(now?.content).replaceAll("&lt;", "<")).toBe(
    JSON.stringify(stored.content),
  );
  expect((await progress.summaries("a"))[0].lessonRevisionId).toBe(
    stored.revisionId,
  );
  // An agent that sends the corrected lesson gets this revision back, not a second lesson.
  const again = (await resolveLesson({
    schema: "lesson/v1",
    ...now?.content,
  })) as ResolvedLesson;
  expect((await lessons.createLesson("a", again)).revisionId).toBe(
    stored.revisionId,
  );

  await restore(db);
  expect(await everything()).toBe(before);
});
