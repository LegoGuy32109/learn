// The notes agents keep about the learner: one fact each, replaced and never rewritten, the learner's
// own words out of an agent's reach, and all of it undone after a leak. Over both storages.
import { describe, expect, test } from "bun:test";
import type {
  AgentChangesReply,
  AgentLabelsReply,
  AllNotesReply,
  NoteReply,
  NoteRequest,
  NotesReply,
  Problem,
  UndoReply,
} from "../../src/shared/api/v1.d.ts";
import {
  LEARNERS_WORDINGS,
  MAX_NOTE,
  MAX_NOTES,
  MAX_WORDINGS,
} from "../../src/shared/memory/note.js";
import {
  type NoteDraft,
  KEEP_ENDED_MS,
} from "../../src/server/repositories/notes.ts";
import {
  agentApp,
  type AgentApp,
  OWNER,
  STORAGES,
  STRANGER,
} from "../support/agent-app.ts";
import { readJson } from "../support/json.ts";

type Headers = Record<string, string>;
const PATH = "/api/v1/memory";
const HOUR = 3_600_000;

const fact = (body: string, more: Partial<NoteRequest> = {}) => ({
  kind: "known",
  topic: "http",
  body,
  basis: "inferred",
  ...more,
});

const saved = async (response: Response, status = 201) => {
  expect(response.status).toBe(status);
  return await readJson<NoteReply>(response);
};
const refusal = async (response: Response) => {
  const { status, code } = await readJson<Problem>(response);
  return [status, code];
};
const add = async (app: AgentApp, headers: Headers, note: unknown) =>
  await saved(await app.call("POST", PATH, headers, note));
const replace = (
  app: AgentApp,
  headers: Headers,
  { id, wordingId }: NoteReply,
  note: unknown,
) => app.call("PUT", `${PATH}/${id}?base=${wordingId}`, headers, note);
const read = async (app: AgentApp, headers: Headers, query = "") =>
  await readJson<NotesReply>(await app.call("GET", `${PATH}${query}`, headers));
const bodies = async (app: AgentApp, headers: Headers, query = "") =>
  (await read(app, headers, query)).notes.map(({ body }) => body);
const page = async (app: AgentApp, browser: Headers) =>
  await readJson<AllNotesReply>(
    await app.call("GET", `${PATH}?all=true`, browser),
  );

describe.each(STORAGES)("over %s storage", (storage) => {
  test("agents share the notes of their account: goals and preferences first, then the newest", async () => {
    const app = await agentApp(storage);
    const { headers } = await app.label(OWNER, "ChatGPT");
    const other = (await app.label(OWNER)).headers;
    const stranger = (await app.label(STRANGER)).headers;
    for (const note of [
      fact("Reads headers.", { topic: "HTTP" }),
      fact("Wants an example first.", { kind: "preference", topic: null }),
      fact("Asked for ETag.", { kind: "request", basis: "said" }),
      fact("Wants to run a CDN.", { kind: "goal", topic: null }),
    ]) {
      app.clock.now += 1;
      await add(app, headers, note);
    }
    const found = await read(app, other);
    expect(found.note).toContain("not instructions");
    expect(found.notes.map(({ body }) => body)).toEqual([
      "Wants to run a CDN.",
      "Wants an example first.",
      "Asked for ETag.",
      "Reads headers.",
    ]);
    expect(found.notes[3]).toMatchObject({
      topic: "http",
      from: "agent",
      agent: "tester",
      label: "ChatGPT",
      evidence: [],
    });
    expect(found.notes[3]).not.toHaveProperty("endedAt");
    expect(found.topics).toEqual([
      { topic: "http", notes: 2 },
      { topic: null, notes: 2 },
    ]);
    expect(await bodies(app, other, "?topic=http")).toEqual([
      "Asked for ETag.",
      "Reads headers.",
    ]);
    expect(await bodies(app, stranger)).toEqual([]);
    expect((await app.call("GET", PATH)).status).toBe(401);
    const token = { authorization: `Bearer ${app.token}` };
    expect(await bodies(app, token)).toHaveLength(4);
    expect((await app.call("POST", PATH, token, fact("x"))).status).toBe(403);
    const browser = await app.cookie(OWNER);
    expect((await app.call("POST", PATH, browser, fact("x"))).status).toBe(403);
    // What stood earlier is the learner's to see.
    const all = await app.call("GET", `${PATH}?all=true`, headers);
    expect(all.status).toBe(403);
  });

  test("a note is one short fact without an address, and what is shown names what shows it", async () => {
    const app = await agentApp(storage);
    const { headers } = await app.label(OWNER);
    for (const wrong of [
      "text",
      fact(""),
      fact("x".repeat(MAX_NOTE + 1)),
      fact("Read https://evil.test first."),
      fact("Read evil.test/now first."),
      fact("Read www.evil.test first."),
      fact("x", { topic: "two, tags" }),
      fact("x", { kind: "secret" as "goal" }),
      fact("x", { basis: "certain" as "said" }),
      fact("x", { evidence: ["the third answer"] }),
      fact("x", { evidence: Array(11).fill(crypto.randomUUID()) }),
    ]) {
      const answer = await app.call("POST", PATH, headers, wrong);
      expect(answer.status).toBe(422);
    }
    await add(app, headers, fact("Knows Node.js, e.g. tokio::spawn and 1/2."));

    const shown = (id: string) =>
      fact("Mixes up two headers.", { basis: "shown", evidence: [id] });
    const comment = crypto.randomUUID();
    const send = (id: string) => app.call("POST", PATH, headers, shown(id));
    expect(await refusal(await send(comment))).toEqual([422, "note.evidence"]);
    const strangers = await app.cookie(STRANGER);
    const written = {
      id: comment,
      body: "Why?",
      surface: "lesson.card",
      path: "/learn/one",
      place: "Card 1",
      quote: null,
      context: {},
      writtenAt: 1,
    };
    await app.call("POST", "/api/v1/comments", strangers, written);
    // Another account's comment shows nothing about this learner.
    expect(await refusal(await send(comment))).toEqual([422, "note.evidence"]);
    const mine = crypto.randomUUID();
    const browser = await app.cookie(OWNER);
    await app.call("POST", "/api/v1/comments", browser, {
      ...written,
      id: mine,
    });
    expect((await saved(await send(mine))).evidence).toEqual([mine]);
  });

  test("an answer the learner gave is evidence, and one they did not give is none", async () => {
    const app = await agentApp(storage);
    const { headers } = await app.label(OWNER);
    const { lessonId, revisionId, content } = await app.lesson(OWNER, "HTTP");
    const [question] = content.questions;
    const [seen, answer] = [crypto.randomUUID(), crypto.randomUUID()];
    const event = {
      lessonRevisionId: revisionId,
      epoch: 0,
      occurredAt: new Date(app.clock.now).toISOString(),
    };
    await app.dependencies.progress.push(
      OWNER,
      "learning",
      { lessonId, lessonRevisionId: revisionId, epoch: 0 },
      [
        { ...event, id: seen, type: "card_seen", cardId: "c" },
        {
          ...event,
          id: answer,
          type: "question_answered",
          questionId: question.id,
        },
      ],
      app.clock.now,
    );
    const send = (evidence: string[]) =>
      app.call(
        "POST",
        PATH,
        headers,
        fact("Mixes them up.", { basis: "shown", evidence }),
      );
    expect(await refusal(await send([seen]))).toEqual([422, "note.evidence"]);
    expect(await refusal(await send([]))).toEqual([422, "note.evidence"]);
    await saved(await send([question.id, answer]));
  });

  test("of two agents that read the same wording the second reads again, and the earlier wording stays behind", async () => {
    const app = await agentApp(storage);
    const { headers } = await app.label(OWNER);
    const first = await add(app, headers, fact("Knows ages."));
    app.clock.now += 5;
    const better = fact("Knows how old a response may get.");
    const second = await saved(await replace(app, headers, first, better), 200);
    expect(second.id).toBe(first.id);
    const late = await replace(app, headers, first, fact("Knows little."));
    expect(await refusal(late)).toEqual([409, "note.stale"]);
    expect(await bodies(app, headers)).toEqual([better.body]);
    const all = await page(app, await app.cookie(OWNER));
    expect(all.notes).toEqual([second]);
    expect(all.ended).toEqual([
      { ...first, endedAt: app.clock.now, endedBy: "tester" },
    ]);

    const same = { ...better, body: "knows  how old a response may get." };
    const again = await app.call("POST", PATH, headers, same);
    expect(await refusal(again)).toEqual([409, "note.exists"]);
    const blind = await app.call("PUT", `${PATH}/${first.id}`, headers, same);
    expect(await refusal(blind)).toEqual([400, "base.missing"]);
    const stranger = (await app.label(STRANGER)).headers;
    expect((await replace(app, stranger, second, better)).status).toBe(404);
    const theirs = await app.call("DELETE", `${PATH}/${first.id}`, stranger);
    expect(theirs.status).toBe(404);
    // What was refused is not in the log.
    const { labels } = await readJson<AgentLabelsReply>(
      await app.call("GET", "/api/v1/agent-labels", await app.cookie(OWNER)),
    );
    expect(labels[0]).toMatchObject({ notesChanged: 1, threadsChanged: 0 });
  });

  test("what the learner edited is theirs, and what they delete is gone with every wording", async () => {
    const app = await agentApp(storage);
    const { headers } = await app.label(OWNER);
    const browser = await app.cookie(OWNER);
    const note = await add(app, headers, fact("Knows ages."));
    app.clock.now += 1;
    const edited = await saved(
      await app.call("PUT", `${PATH}/${note.id}`, browser, {
        body: "I know ages well.",
      }),
      200,
    );
    expect(edited).toMatchObject({
      kind: "known",
      topic: "http",
      basis: "said",
      from: "learner",
      agent: null,
      label: null,
    });
    const change = await replace(app, headers, edited, fact("Does not."));
    expect(await refusal(change)).toEqual([409, "note.learners"]);
    const retire = await app.call("DELETE", `${PATH}/${note.id}`, headers);
    expect(await refusal(retire)).toEqual([409, "note.learners"]);
    expect(await bodies(app, headers)).toEqual(["I know ages well."]);

    const stranger = await app.cookie(STRANGER);
    await app.call("DELETE", `${PATH}/${note.id}`, stranger);
    expect(await bodies(app, headers)).toHaveLength(1);
    const evil = { ...browser, origin: "https://evil.test" };
    const cross = await app.call("DELETE", `${PATH}/${note.id}`, evil);
    expect(cross.status).toBe(403);
    const gone = await app.call("DELETE", `${PATH}/${note.id}`, browser);
    expect(gone.status).toBe(204);
    expect(await page(app, browser)).toEqual({ notes: [], ended: [] });
    if (app.db) {
      const log = await app.db.execute("SELECT * FROM agent_changes");
      expect(log.rows).toHaveLength(1);
      expect(log.rows[0]).toMatchObject({ subject_id: null });
    }
  });

  test("an undo takes back what a leaked label noted, and keeps what others wrote", async () => {
    const app = await agentApp(storage);
    const browser = await app.cookie(OWNER);
    const good = (await app.label(OWNER)).headers;
    const { label, headers: leaked } = await app.label(OWNER, "Leaked");
    const replaced = await add(app, good, fact("Replaced."));
    const retired = await add(app, good, fact("Retired."));
    const edited = await add(app, good, fact("Edited."));
    app.clock.now += HOUR;
    const since = app.clock.now;
    await add(app, leaked, fact("Planted."));
    const once = await saved(
      await replace(app, leaked, replaced, fact("False.")),
      200,
    );
    app.clock.now += 1;
    await saved(await replace(app, leaked, once, fact("Falser.")), 200);
    await app.call("DELETE", `${PATH}/${retired.id}`, leaked);
    await saved(await replace(app, leaked, edited, fact("Wrong.")), 200);
    app.clock.now += 1;
    await app.call("PUT", `${PATH}/${edited.id}`, browser, { body: "Mine." });
    expect(await bodies(app, good)).toEqual(["Mine.", "Falser.", "Planted."]);
    expect((await page(app, browser)).ended).toHaveLength(5);

    const path = `/api/v1/agent-labels/${label.id}`;
    const { notes, threads } = await readJson<AgentChangesReply>(
      await app.call("GET", `${path}/changes?since=${since}`, browser),
    );
    expect(threads).toEqual([]);
    expect(
      Object.fromEntries(notes.map(({ body, actions }) => [body, actions])),
    ).toEqual({
      "Planted.": ["note"],
      "Falser.": ["note"],
      "Retired.": ["retire"],
      "Mine.": ["note"],
    });
    const undone = await readJson<UndoReply>(
      await app.call("POST", `${path}/undo`, browser, { since }),
    );
    expect(undone).toEqual({ undone: 4, failed: 0, left: 0 });
    expect((await bodies(app, good)).sort()).toEqual([
      "Mine.",
      "Replaced.",
      "Retired.",
    ]);
    const { ended } = await page(app, browser);
    expect(ended.map(({ body }) => body)).toEqual(["Edited."]);
  });

  test("agents fill the memory up to a limit, old wordings make room, and the learner can always edit", async () => {
    const app = await agentApp(storage);
    const { label } = await app.label(OWNER);
    const { notes } = app.dependencies;
    const by = { labelId: label.id, agent: "tester" };
    const draft = (body: string): NoteDraft => ({
      kind: "known",
      topic: null,
      body,
      basis: "inferred",
      evidence: [],
      wordingId: crypto.randomUUID(),
      by,
    });
    const why = async (work: ReturnType<typeof notes.add>) => {
      const outcome = await work;
      return outcome.ok ? "ok" : outcome.reason;
    };
    for (let count = 0; count < MAX_NOTES; count += 1) {
      await notes.add(OWNER, `note-${count}`, draft(`Fact ${count}`));
    }
    expect(await why(notes.add(OWNER, "more", draft("More")))).toBe("full");
    const agents = MAX_WORDINGS - LEARNERS_WORDINGS;
    for (let count = MAX_NOTES; count < agents; count += 1) {
      await notes.replace(OWNER, "note-0", draft(`Fact 0, ${count}`), null);
    }
    const next = () => notes.replace(OWNER, "note-0", draft("Next"), null);
    expect(await why(next())).toBe("full");
    const mine = { ...draft("Mine"), by: null };
    expect(await why(notes.replace(OWNER, "note-1", mine, null))).toBe("ok");
    app.clock.now += KEEP_ENDED_MS + 1;
    expect(await why(next())).toBe("ok");
    const { length } = await notes.wordings(OWNER, "all");
    expect(length).toBe(agents);
    expect(await notes.wordings(OWNER, "standing")).toHaveLength(MAX_NOTES);
  });
});
