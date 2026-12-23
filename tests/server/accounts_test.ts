// One account kept apart from the others: what it reads, how much it stores, and that deleting it
// leaves nothing of it and touches nobody else. Over both storages.
import { describe, expect, test } from "bun:test";
import type { Client } from "../../src/server/db.ts";
import { TooManyLessonsError } from "../../src/server/errors.ts";
import {
  MAX_LESSONS,
  type ResolvedLesson,
} from "../../src/server/repositories/lessons.ts";
import { resolveLesson } from "../../src/shared/authoring/resolver.js";
import type { RecoveryCodeReply } from "../../src/shared/api/v1.d.ts";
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

const codeOf = async (response: Response) =>
  (await readJson<{ code?: string }>(response)).code;

async function resolved(title: string): Promise<ResolvedLesson> {
  const outcome = await resolveLesson(authoredLesson(title));
  if (!outcome.valid) throw new Error("The test lesson is not valid");
  return outcome;
}

/** Give an account something of every kind it can have. */
async function fill(app: AgentApp, account: string) {
  const { dependencies: d, clock } = app;
  const cookie = await app.cookie(account);
  const { headers: label } = await app.label(account);
  const kept = await app.lesson(account, `Kept by ${account}`);
  const gone = await app.lesson(account, `Deleted by ${account}`);
  await d.lessons.setTags(account, [kept.lessonId], {
    add: ["tokio"],
    remove: [],
  });
  await d.lessons.setArchived(account, [kept.lessonId], true);
  // Through the label, so the change log has a row.
  const removed = await app.call(
    "DELETE",
    `/api/v1/lessons/${gone.lessonId}`,
    label,
  );
  expect(removed.status).toBe(200);
  const forGood = await app.lesson(account, `Deleted for good by ${account}`);
  await d.lessons.setArchived(account, [forGood.lessonId], true);
  expect(await d.erasures.erase(account, [forGood.lessonId])).toHaveLength(1);
  const scope = {
    lessonId: kept.lessonId,
    lessonRevisionId: kept.revisionId,
    epoch: 0,
  };
  for (const stream of ["learning", "navigation"] as const) {
    const event = {
      id: crypto.randomUUID(),
      type: "card_viewed",
      lessonRevisionId: kept.revisionId,
      epoch: 0,
      occurredAt: "2026-12-23T12:00:00.000Z",
    };
    await d.progress.push(account, stream, scope, [event], clock.now);
  }
  const comment = await app.call("POST", "/api/v1/comments", cookie, {
    id: crypto.randomUUID(),
    body: "What does this mean?",
    surface: "card",
    path: `/learn/${kept.lessonId}`,
    place: "A card",
    quote: "a quote",
    context: {},
    writtenAt: clock.now,
  });
  expect(comment.status).toBe(201);
  const { id } = await readJson<{ id: string }>(comment);
  const reply = await app.call(
    "POST",
    `/api/v1/comments/${id}/replies`,
    label,
    { after: id, body: "It means this." },
  );
  expect(reply.status).toBe(201);
  const note = await app.call("POST", "/api/v1/memory", label, {
    kind: "goal",
    body: "Wants to know what this means.",
    basis: "shown",
    evidence: [id],
  });
  expect(note.status).toBe(201);
  const invite = await app.call("POST", "/api/v1/sign-in-invites", cookie);
  const { path } = await readJson<{ path: string }>(invite);
  const token = path.slice("/sign-in/".length);
  const code = await readJson<RecoveryCodeReply>(
    await app.call("POST", "/api/v1/recovery-code", cookie),
  );
  return { cookie, label, kept, scope, invite: token, code: code.code };
}

/** Every row of every table, as text, by table. */
async function dump(db: Client): Promise<Map<string, string[]>> {
  const tables = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  const rows = new Map<string, string[]>();
  for (const { name } of tables.rows) {
    const found = await db.execute(`SELECT * FROM ${String(name)}`);
    rows.set(
      String(name),
      found.rows.map((row) => JSON.stringify(row)),
    );
  }
  return rows;
}

describe.each(STORAGES)("over %s", (storage) => {
  test("nobody learns, opens or is shown a lesson of another account, a published one neither", async () => {
    const app = await agentApp(storage);
    const { lessons } = app.dependencies;
    const mine = await app.lesson(OWNER, "Mine");
    if (app.db) {
      await app.db.execute(
        "UPDATE lesson_revisions SET status = 'published', published_at = 1",
      );
    } else mine.status = "published";
    expect((await lessons.featured(OWNER))?.lessonId).toBe(mine.lessonId);
    expect(await lessons.featured(STRANGER)).toBeNull();
    expect(
      (await lessons.learnableRevision(OWNER, mine.revisionId))?.lessonId,
    ).toBe(mine.lessonId);
    expect(
      await lessons.learnableRevision(STRANGER, mine.revisionId),
    ).toBeNull();

    const stranger = await app.cookie(STRANGER);
    const push = await app.call(
      "POST",
      "/api/v1/progress/learning-events",
      { ...stranger, origin: ORIGIN },
      { lessonRevisionId: mine.revisionId, epoch: 0, events: [] },
    );
    expect(push.status).toBe(404);
    expect(await codeOf(push)).toBe("revision.unknown");
    for (const path of ["/", `/learn/${mine.lessonId}`]) {
      const page = await (await app.call("GET", path, stranger)).text();
      expect(page).toContain('"signedIn":true');
      expect(page).not.toContain("__LESSON__");
      expect(page).not.toContain(mine.lessonId);
    }
  });

  test(`an account stops at ${MAX_LESSONS} lessons, deleted ones included`, async () => {
    const app = await agentApp(storage);
    const { lessons } = app.dependencies;
    const template = await resolved("One of many");
    const first = await lessons.createLesson(OWNER, template);
    for (let n = 1; n < MAX_LESSONS; n += 1) {
      await lessons.createLesson(OWNER, {
        ...template,
        fingerprint: `sha256:${n}`,
      });
    }
    await lessons.deleteLesson(OWNER, first.lessonId, null);
    await expect(
      lessons.createLesson(OWNER, { ...template, fingerprint: "sha256:more" }),
    ).rejects.toBeInstanceOf(TooManyLessonsError);
    expect(await lessons.shelf(OWNER)).toHaveLength(MAX_LESSONS - 1);

    // An agent is told, and what stored nothing does not count as a change.
    const { headers } = await app.label(OWNER);
    const refused = await app.call(
      "POST",
      "/api/v1/lessons",
      headers,
      authoredLesson("One too many"),
    );
    expect(refused.status).toBe(409);
    expect(await codeOf(refused)).toBe("lessons.limit");
    expect(
      (await app.dependencies.agents.labels(OWNER))[0].lessonsChanged,
    ).toBe(0);

    // What is there can still be updated, and another account is not affected.
    const [newest] = await lessons.shelf(OWNER);
    const updated = await app.call(
      "POST",
      `/api/v1/lessons/${newest.lessonId}/revisions?base=${newest.latestRevisionId}`,
      headers,
      authoredLesson("An update"),
    );
    expect(updated.status).toBe(201);
    await app.lesson(STRANGER, "Somebody else's first");
  });

  test("only the learner's own browser can delete the account", async () => {
    const app = await agentApp(storage);
    const mine = await fill(app, OWNER);
    const refusals: Array<[Record<string, string>, number]> = [
      [{}, 401],
      [{ authorization: `Bearer ${app.token}` }, 401],
      [mine.label, 403],
      [{ ...mine.cookie, origin: "https://elsewhere.test" }, 403],
    ];
    for (const [headers, status] of refusals) {
      const refused = await app.call("DELETE", "/api/v1/account", headers);
      expect(refused.status).toBe(status);
      expect(refused.headers.get("set-cookie")).toBeNull();
    }
    expect(await app.dependencies.lessons.shelf(OWNER)).toHaveLength(1);
  });

  test("a deleted account leaves nothing, opens nothing, and nobody else notices", async () => {
    const app = await agentApp(storage);
    const { dependencies: d } = app;
    const theirs = await fill(app, STRANGER);
    const others = app.db && (await dump(app.db));
    const mine = await fill(app, OWNER);

    const gone = await app.call("DELETE", "/api/v1/account", mine.cookie);
    expect(gone.status).toBe(204);
    expect(gone.headers.get("set-cookie")).toContain("Max-Age=0");

    // Nothing that opened the account does so anymore.
    for (const headers of [
      mine.cookie,
      mine.label,
      ...(app.db ? [{ authorization: `Bearer ${app.token}` }] : []),
    ]) {
      const shelf = await app.call("GET", "/api/v1/shelf", headers);
      expect(shelf.status).toBe(401);
    }
    const again = await app.call("DELETE", "/api/v1/account", mine.cookie);
    expect(again.status).toBe(401);
    const recovery = await app.call(
      "POST",
      "/api/v1/recoveries",
      {},
      { code: mine.code },
    );
    expect(recovery.status).toBe(403);
    const link = await app.call("GET", `/sign-in/${mine.invite}`);
    expect(link.status).toBe(404);

    // Asked directly, no repository knows it.
    expect(await d.lessons.shelf(OWNER)).toEqual([]);
    expect(await d.lessons.deletedLessons(OWNER)).toEqual([]);
    expect(await d.progress.summaries(OWNER)).toEqual([]);
    expect(await d.progress.all(OWNER, "navigation", mine.scope)).toEqual([]);
    expect(await d.agents.labels(OWNER)).toEqual([]);
    expect(
      await d.comments.list(OWNER, {
        since: 0,
        until: Number.MAX_SAFE_INTEGER,
        surface: null,
        waiting: false,
        after: null,
        limit: 10,
      }),
    ).toEqual([]);

    // The other account has all it had.
    expect(await d.lessons.shelf(STRANGER)).toHaveLength(1);
    expect(await d.lessons.deletedLessons(STRANGER)).toHaveLength(1);
    expect(
      await d.progress.all(STRANGER, "learning", theirs.scope),
    ).toHaveLength(1);
    const shelf = await app.call("GET", "/api/v1/shelf", theirs.label);
    expect(shelf.status).toBe(200);
    if (app.db && others) {
      const left = await dump(app.db);
      for (const [table, rows] of others) {
        // The owner had an account and a token before.
        const before = rows.filter((row) => !row.includes(`"${OWNER}"`));
        const now = left.get(table) ?? [];
        // Using a label notes the time on it, and the wrong code above counts as a try.
        if (table === "recovery_attempts") continue;
        if (table === "agent_labels") expect(now).toHaveLength(before.length);
        else expect(now).toEqual(before);
      }
    }
  });
});

test("every table that names an account is emptied of it, and the test account has a row in each", async () => {
  const app = await agentApp("sql");
  const db = app.db!;
  await fill(app, OWNER);
  await db.execute({
    sql: "INSERT INTO passkey_credentials(id, account_id, public_key, sign_count, created_at) VALUES ('p', ?, 'k', 0, 1)",
    args: [OWNER],
  });
  await db.execute({
    sql: "INSERT INTO webauthn_challenges(challenge, account_id, purpose, expires_at) VALUES ('c', ?, 'register', 1)",
    args: [OWNER],
  });
  const columns = await db.execute(
    "SELECT m.name AS tab, c.name AS col FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND (c.name LIKE '%account_id' OR (m.name = 'accounts' AND c.name = 'id'))",
  );
  expect(columns.rows.length).toBeGreaterThan(14);
  const count = async (table: unknown, column: unknown) => {
    const found = await db.execute({
      sql: `SELECT COUNT(*) AS n FROM ${String(table)} WHERE ${String(column)} = ?`,
      args: [OWNER],
    });
    return Number(found.rows[0].n);
  };
  for (const { tab, col } of columns.rows) {
    expect([tab, (await count(tab, col)) > 0]).toEqual([tab, true]);
  }
  await app.dependencies.accounts.remove(OWNER);
  for (const { tab, col } of columns.rows) {
    expect([tab, await count(tab, col)]).toEqual([tab, 0]);
  }
  const broken = await db.execute("SELECT * FROM pragma_foreign_key_check");
  expect(broken.rows).toEqual([]);
  const sources = await db.execute("SELECT id FROM lesson_sources");
  expect(sources.rows).toEqual([]);
});
