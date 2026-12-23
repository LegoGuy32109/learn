// @ts-check
// Sends the comments this device changed, then reads the account's list. A comment is on the device
// before any request leaves, and stays marked until the server has it. One cycle runs at a time.
import { field } from "../../shared/json.js";
import { apiFetch } from "../api.js";
import { isComment } from "./place.js";
import { after } from "./thread.js";

/** @typedef {import("./place.js").Comment} Comment */
/** @typedef {import("./store.js").CommentRecord} CommentRecord */
/** @typedef {import("./store.js").CommentStore} CommentStore */
/** @typedef {import("./thread.js").Step} Step */
/** @typedef {import("../api.js").Fetch} Fetch */

const PATH = "/api/v1/comments";
/** How long after a failure that can pass the device tries again by itself. */
export const RETRY_MS = 30_000;

/**
 * @param {object} options
 * @param {CommentStore} options.store
 * @param {() => Promise<void> | void} options.onChange  The device's comments may have changed
 * @param {Fetch} [options.send]
 * @param {(work: () => void, delay: number) => void} [options.later]
 */
export function createCommentSync({
  store,
  onChange,
  send = (input, init) => apiFetch(input, init),
  later = (work, delay) => void setTimeout(work, delay),
}) {
  let enabled = false;
  /** @type {Promise<void>|null} */
  let running = null;
  let again = false;
  let wantsList = false;
  let retrying = false;

  /**
   * @param {string} method
   * @param {string} path
   * @param {unknown} [body]
   * @returns {Promise<{ status: number, body: unknown }>}  Status 0 when the server was not reached
   */
  async function call(method, path, body) {
    try {
      const response = await send(path, {
        method,
        cache: "no-store",
        headers: {
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return {
        status: response.status,
        body: await response.json().catch(() => null),
      };
    } catch {
      return { status: 0, body: null };
    }
  }

  /** Send one change. False when the rest has to wait too. @param {CommentRecord} record */
  async function push({ id, comment, sent, change }) {
    const path = `${PATH}/${encodeURIComponent(id)}`;
    const { status, body } =
      change === "delete"
        ? await call("DELETE", path)
        : sent
          ? await call("PUT", path, { body: comment.body })
          : await call("POST", PATH, comment);
    if (status === 401) {
      enabled = false;
      return false;
    }
    if (status === 0 || status === 429 || status >= 500) {
      retry();
      return false;
    }
    /** The learner may have changed it again since. @param {CommentRecord} now */
    const same = (now) =>
      now.change === change && now.comment.body === comment.body;
    const detail = field(body, "detail");
    await store.update(id, (now) => {
      if (!now) return undefined;
      if (status < 300) {
        if (change === "delete") return null;
        return same(now)
          ? { ...now, sent: true, change: null, problem: null }
          : { ...now, sent: true };
      }
      // Deleted on another device: what is gone stays gone.
      if (status === 404) return null;
      return same(now)
        ? {
            ...now,
            problem:
              typeof detail === "string"
                ? detail
                : "The server did not take this comment.",
          }
        : undefined;
    });
    return true;
  }

  /** @param {string} path @param {Step} step */
  function request(path, step) {
    switch (step.kind) {
      case "reply": {
        const { replyId: id, body, writtenAt } = step;
        return call("POST", `${path}/replies`, { id, body, writtenAt });
      }
      case "edit":
        return call("PUT", `${path}/replies/${step.replyId}`, {
          body: step.body,
        });
      case "remove":
        return call("DELETE", `${path}/replies/${step.replyId}`);
      case "settled":
        return call("PUT", `${path}/settled`, { settled: step.settled });
      case "read":
        return call("PUT", `${path}/read`, { at: step.at });
    }
  }

  /** Send what the learner did in one thread, in order. False when the rest has to wait too. @param {string} id */
  async function pushThread(id) {
    const record = (await store.all()).find((one) => one.id === id);
    // The thread starts with the comment, so nothing goes before it, and nothing after it is gone.
    if (!record?.sent || record.change === "delete") return true;
    const path = `${PATH}/${encodeURIComponent(id)}`;
    for (const step of record.steps ?? []) {
      if (step.problem) continue;
      const { status, body } = await request(path, step);
      if (status === 401) {
        enabled = false;
        return false;
      }
      if (status === 0 || status === 429 || status >= 500) {
        retry();
        return false;
      }
      const done = status < 300;
      // Another device deleted the comment. Of an edit it can also be the reply that is gone.
      const gone = status === 404 && step.kind !== "edit";
      const detail = field(body, "detail");
      const words = step.kind === "reply" || step.kind === "edit";
      await store.update(id, (now) => {
        if (!now) return undefined;
        if (gone) return null;
        const steps = now.steps ?? [];
        const others = steps.filter(({ key }) => key !== step.key);
        if (done) {
          const comment = isComment(body) ? body : after(now.comment, step);
          return {
            ...now,
            comment: now.change
              ? { ...comment, body: now.comment.body }
              : comment,
            steps: others,
          };
        }
        if (!words || status === 404) return { ...now, steps: others };
        const problem =
          typeof detail === "string"
            ? detail
            : "The server did not take this reply.";
        return {
          ...now,
          steps: steps.map((one) =>
            one.key === step.key ? { ...one, problem } : one,
          ),
        };
      });
      if (gone) return true;
    }
    return true;
  }

  /** @returns {Promise<Comment[]|null>} */
  async function list() {
    /** @type {Comment[]} */
    const found = [];
    let cursor = "";
    do {
      const query = new URLSearchParams({ since: "0" });
      if (cursor) query.set("cursor", cursor);
      const { status, body } = await call("GET", `${PATH}?${query}`);
      const page = field(body, "comments");
      if (status !== 200 || !Array.isArray(page)) {
        if (status === 401) enabled = false;
        return null;
      }
      found.push(...page.filter(isComment));
      const next = field(body, "cursor");
      cursor = typeof next === "string" ? next : "";
    } while (cursor);
    return found;
  }

  function retry() {
    if (retrying) return;
    retrying = true;
    later(() => {
      retrying = false;
      run();
    }, RETRY_MS);
  }

  async function cycle() {
    do {
      again = false;
      let clear = true;
      for (const record of await store.all()) {
        if (!enabled) return;
        if (record.change && !record.problem) clear = await push(record);
        if (clear && record.steps?.length) clear = await pushThread(record.id);
        if (!clear) break;
      }
      if (clear && wantsList) {
        wantsList = false;
        const comments = await list();
        if (comments && enabled) await store.merge(comments);
        else wantsList = true;
      }
      await onChange();
    } while (again && enabled);
  }

  /** @returns {Promise<void>} */
  function run() {
    if (!enabled) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = cycle().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    /** A guest sends and reads nothing. @param {boolean} value */
    setEnabled(value) {
      enabled = value;
    },
    /** Send what is waiting. Resolves when the cycle has ended. */
    push: run,
    /** Send what is waiting, then read what other devices changed. */
    sync() {
      wantsList = true;
      return run();
    },
  };
}
