// @ts-check
// Sends the comments this device changed, then reads the account's list. A comment is on the device
// before any request leaves, and stays marked until the server has it. One cycle runs at a time.
import { field } from "../../shared/json.js";
import { apiFetch } from "../api.js";
import { isComment } from "./place.js";

/** @typedef {import("./place.js").Comment} Comment */
/** @typedef {import("./store.js").CommentRecord} CommentRecord */
/** @typedef {import("./store.js").CommentStore} CommentStore */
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
        if (!record.change || record.problem) continue;
        clear = await push(record);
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
