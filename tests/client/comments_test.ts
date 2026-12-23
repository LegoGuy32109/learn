// Where a comment stands in a Card, and how the device's comments reach the server: a scripted server
// and a store in memory, so a lost reply, a second edit and a deletion elsewhere can be played out.
import { expect, test } from "bun:test";
import {
  cardComment,
  cardText,
  commentsOn,
  findQuote,
  quoteAt,
} from "../../src/client/comments/place.js";
import { type CommentRecord, merged } from "../../src/client/comments/store.js";
import { createCommentSync, RETRY_MS } from "../../src/client/comments/sync.js";
import { readComment } from "../../src/shared/comments/comment.js";
import type { CommentRequest } from "../../src/shared/api/v1.d.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";

const PARTS = [
  "Fresh or stale",
  "A copy is fresh for a time.",
  "Then it is stale.",
];
const lesson = structuredClone(DEMO_LESSON);
const [card, other] = lesson.concepts[0].cards;
const partsOf = ({ heading, body }: typeof card) => [heading, ...body];

/** The place of `words` in the parts, as a selection would give it. */
function select(parts: string[], words: string) {
  const start = cardText(parts).indexOf(words);
  return { start, end: start + words.length };
}

function comment(
  quote: string,
  cardId = card.id,
  change: Partial<CommentRequest> = {},
): CommentRequest {
  const parts = partsOf(card);
  const at = quoteAt(parts, select(parts, quote)) ?? {
    quote,
    paragraph: 0,
    start: 0,
  };
  return {
    ...cardComment(lesson, cardId, at, "Why?", {
      id: crypto.randomUUID(),
      writtenAt: 1,
      path: `/learn/${lesson.lessonId}`,
    }),
    ...change,
  };
}

test("a quote names its paragraph and position, without the space around it", () => {
  expect(quoteAt(PARTS, select(PARTS, " is fresh "))).toStrictEqual({
    quote: "is fresh",
    paragraph: 1,
    start: 7,
  });
  expect(quoteAt(PARTS, select(PARTS, "stale\nA copy"))).toStrictEqual({
    quote: "stale\nA copy",
    paragraph: 0,
    start: 9,
  });
  // The whole Card, and the line break before the last paragraph.
  expect(quoteAt(PARTS, { start: 0, end: 1000 })?.quote).toBe(cardText(PARTS));
  const end = cardText(PARTS).indexOf("Then");
  expect(quoteAt(PARTS, { start: end - 1, end })).toBeNull();
});

test("a long quote keeps its first 500 characters and never half of one", () => {
  const long = quoteAt(["x".repeat(499) + "😀".repeat(9)], {
    start: 0,
    end: 517,
  });
  expect(long?.quote).toBe("x".repeat(499));
});

test("the quote is found where it was, or as near as it is now", () => {
  const twice = { quote: "stale", context: { paragraph: 2, start: 11 } };
  expect(findQuote(PARTS, twice)).toStrictEqual({ start: 54, end: 59 });
  const first = { quote: "stale", context: { paragraph: 0, start: 9 } };
  expect(findQuote(PARTS, first)).toStrictEqual({ start: 9, end: 14 });
  // A context another version wrote differently still finds the text.
  expect(findQuote(PARTS, { quote: "stale", context: {} })?.start).toBe(9);
  expect(findQuote(PARTS, { quote: "gone", context: {} })).toBeNull();
  expect(findQuote(PARTS, { quote: null, context: {} })).toBeNull();
});

test("a comment on a Card passes the server's own check", () => {
  const made = comment(card.body[0].slice(0, 20));
  expect(readComment(made)).toStrictEqual(made);
  expect(made.place).toBe(
    `${lesson.title}, ${lesson.concepts[0].title}, Card 1 of ${lesson.concepts[0].cards.length}`,
  );
});

test("a Card shows its own comments, and those of a Card that an update replaced", () => {
  const quote = card.body[0].slice(0, 20);
  const on = (cardId: string, made: CommentRequest) =>
    commentsOn(lesson, cardId, [{ comment: made }], partsOf).length;
  expect(on(card.id, comment(quote))).toBe(1);
  expect(on(other.id, comment(quote))).toBe(0);
  expect(on(card.id, comment(quote, "replaced"))).toBe(1);
  // A Card that is still there but lost the text shows nothing, and neither does another Card.
  expect(on(other.id, comment(quote, other.id))).toBe(0);
  expect(on(card.id, comment(quote, other.id))).toBe(0);
  expect(on(card.id, comment(quote, card.id, { surface: "shelf" }))).toBe(0);
  const elsewhere = comment(quote);
  elsewhere.context.lessonId = "another";
  expect(on(card.id, elsewhere)).toBe(0);
});

interface Sent {
  method: string;
  path: string;
  body: unknown;
}

/** The device's store in memory and a server that answers what the test says. */
function world(answer: (sent: Sent) => { status: number; body?: unknown }) {
  const records = new Map<string, CommentRecord>();
  const requests: Sent[] = [];
  const timers: number[] = [];
  let during: (() => void) | null = null;
  const sync = createCommentSync({
    store: {
      all: () => Promise.resolve([...records.values()]),
      update(id, change) {
        const next = change(records.get(id));
        if (next === null) records.delete(id);
        else if (next) records.set(id, next);
        return Promise.resolve();
      },
      merge(comments) {
        const { put, remove } = merged([...records.values()], comments);
        for (const record of put) records.set(record.id, record);
        for (const id of remove) records.delete(id);
        return Promise.resolve();
      },
      forget: () => Promise.resolve(),
    },
    onChange: () => {},
    send(input, init) {
      const sent = {
        method: init?.method ?? "GET",
        path: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      };
      requests.push(sent);
      during?.();
      during = null;
      const { status, body } = answer(sent);
      if (!status) return Promise.reject(new TypeError("offline"));
      return Promise.resolve(
        status === 204
          ? new Response(null, { status })
          : Response.json(body ?? {}, { status }),
      );
    },
    later: (_work, delay) => void timers.push(delay),
  });
  sync.setEnabled(true);
  return {
    records,
    requests,
    timers,
    sync,
    /** Run this while the next request is on its way. */
    meanwhile(work: () => void) {
      during = work;
    },
    put(change: Partial<CommentRecord> = {}) {
      const made = comment("x");
      const record: CommentRecord = {
        id: made.id,
        comment: made,
        sent: false,
        change: "save",
        problem: null,
        ...change,
      };
      records.set(record.id, record);
      return record;
    },
  };
}

const methods = (requests: Sent[]) => requests.map(({ method }) => method);
const empty = { status: 200, body: { comments: [], cursor: null } };

test("a new comment is posted, an edited one put and a deleted one deleted", async () => {
  const { put, records, requests, sync } = world(({ method }) => ({
    status: method === "DELETE" ? 204 : 200,
  }));
  const fresh = put();
  const edited = put({ sent: true });
  const deleted = put({ sent: true, change: "delete" });
  await sync.push();
  expect(methods(requests)).toStrictEqual(["POST", "PUT", "DELETE"]);
  expect(requests[0].body).toStrictEqual(fresh.comment);
  expect(requests[1].body).toStrictEqual({ body: edited.comment.body });
  expect(records.get(fresh.id)).toMatchObject({ sent: true, change: null });
  expect(records.get(edited.id)?.change).toBeNull();
  expect(records.has(deleted.id)).toBe(false);
  await sync.push();
  expect(requests).toHaveLength(3);
});

test("without a connection everything waits, and is sent later", async () => {
  let status = 0;
  const { put, records, requests, sync, timers } = world(() => ({ status }));
  const first = put();
  put();
  for (status of [0, 429, 503]) {
    await sync.push();
    expect(records.get(first.id)?.change).toBe("save");
  }
  // One request a try, not one a comment, and one timer at a time.
  expect(requests).toHaveLength(3);
  expect(timers).toStrictEqual([RETRY_MS]);
  status = 201;
  await sync.push();
  expect([...records.values()].every(({ change }) => !change)).toBe(true);
});

test("a comment edited or deleted while it is being sent is sent again", async () => {
  const { put, records, requests, sync, meanwhile } = world(({ method }) => ({
    status: method === "DELETE" ? 204 : 201,
  }));
  const record = put();
  meanwhile(() => {
    records.set(record.id, {
      ...record,
      comment: { ...record.comment, body: "Newer" },
    });
    sync.push();
  });
  await sync.push();
  expect(methods(requests)).toStrictEqual(["POST", "PUT"]);
  expect(requests[1].body).toStrictEqual({ body: "Newer" });
  const now = records.get(record.id)!;
  records.set(record.id, { ...now, change: "save" });
  meanwhile(() => {
    records.set(record.id, { ...now, change: "delete" });
    sync.push();
  });
  await sync.push();
  expect(methods(requests).slice(2)).toStrictEqual(["PUT", "DELETE"]);
  expect(records.size).toBe(0);
});

test("a comment deleted on another device does not come back", async () => {
  const { put, records, sync } = world(() => ({ status: 404 }));
  put({ sent: true });
  await sync.push();
  expect(records.size).toBe(0);
});

test("a refused comment stays with the reason and is not sent again as it is", async () => {
  const { put, records, requests, sync } = world(() => ({
    status: 409,
    body: { detail: "An account can have 2000 comments." },
  }));
  const record = put();
  await sync.push();
  await sync.push();
  expect(requests).toHaveLength(1);
  expect(records.get(record.id)).toMatchObject({
    change: "save",
    problem: "An account can have 2000 comments.",
  });
});

test("the server's list decides, except about what is still waiting", async () => {
  const first = comment("x", card.id, { body: "from another device" });
  const second = comment("x");
  const { put, records, requests, sync } = world(({ method, path }) =>
    method !== "GET"
      ? { status: 0 }
      : path.includes("cursor=")
        ? { status: 200, body: { comments: [second], cursor: null } }
        : { status: 200, body: { comments: [first], cursor: "next page" } },
  );
  const gone = put({ sent: true, change: null });
  await sync.sync();
  expect(records.has(gone.id)).toBe(false);
  expect(records.get(first.id)?.comment.body).toBe("from another device");
  expect(records.has(second.id)).toBe(true);
  expect(requests.map(({ path }) => path)).toStrictEqual([
    "/api/v1/comments?since=0",
    "/api/v1/comments?since=0&cursor=next+page",
  ]);
  expect(merged([{ ...gone, change: "delete" }], [gone.comment])).toStrictEqual(
    { put: [], remove: [] },
  );
});

test("a guest and an expired session send nothing more", async () => {
  const { put, records, requests, sync } = world(() => ({ status: 401 }));
  put();
  await sync.sync();
  await sync.sync();
  expect(requests).toHaveLength(1);
  expect(records.size).toBe(1);
  const guest = world(() => empty);
  guest.sync.setEnabled(false);
  await guest.sync.sync();
  expect(guest.requests).toHaveLength(0);
});
