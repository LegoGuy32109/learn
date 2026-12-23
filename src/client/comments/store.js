// @ts-check
// The learner's comments on this device. They have a database of their own: a page from an older
// version keeps its connection to the first one open, and would hold up an upgrade of it.
import { field } from "../../shared/json.js";
import { databaseName } from "../storage/holder.js";
import { isComment } from "./place.js";
import { areSteps } from "./thread.js";

/** @typedef {import("./place.js").Comment} Comment */

/**
 * One comment, and what the server does not know about it yet.
 * @typedef {object} CommentRecord
 * @property {string} id
 * @property {Comment} comment
 * @property {boolean} sent       The server has had it
 * @property {"save" | "delete" | null} change  What is still to be sent
 * @property {string | null} problem  Why the server refused the change; it is not sent again as it is
 * @property {import("./thread.js").Step[]} [steps]  What the learner did in its thread since, still to be sent, in order
 */

export const COMMENTS_DB = "learn-comments-v1";
const STORE = "comments";

/** @param {unknown} value @returns {value is CommentRecord} */
function isRecord(value) {
  return (
    typeof field(value, "id") === "string" &&
    isComment(field(value, "comment")) &&
    areSteps(field(value, "steps") ?? [])
  );
}

/**
 * One transaction over the comments. The connection closes with it, so nothing waits for this page.
 * @template T
 * @param {IDBTransactionMode} mode
 * @param {(records: unknown[], store: IDBObjectStore) => T} work
 * @returns {Promise<T>}
 */
function transact(mode, work) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName(COMMENTS_DB), 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction(STORE, mode);
      const store = transaction.objectStore(STORE);
      const read = store.getAll();
      /** @type {T} */
      let result;
      read.onsuccess = () => {
        result = work(read.result, store);
      };
      transaction.oncomplete = () => {
        db.close();
        resolve(result);
      };
      transaction.onabort = () => {
        db.close();
        reject(transaction.error);
      };
    };
  });
}

/**
 * Change every record at once. `change` gets what the device has now, so a comment the learner edited
 * while a request was on its way is not overwritten with the old text.
 * @typedef {object} CommentStore
 * @property {() => Promise<CommentRecord[]>} all
 * @property {(id: string, change: (now: CommentRecord | undefined) => CommentRecord | null | undefined) => Promise<void>} update
 *   Null removes the record, and undefined leaves it as it is
 * @property {(comments: Comment[]) => Promise<void>} merge  What the server has now; it decides about everything that is not waiting to be sent
 * @property {(which: "sent" | "all") => Promise<void>} forget
 */

/**
 * What a full list from the server changes on this device.
 * @param {CommentRecord[]} records
 * @param {Comment[]} comments
 * @returns {{ put: CommentRecord[], remove: string[] }}
 */
export function merged(records, comments) {
  const known = new Map(records.map((record) => [record.id, record]));
  const held = new Set(comments.map(({ id }) => id));
  return {
    put: comments.flatMap((comment) => {
      const { id } = comment;
      const now = known.get(id);
      if (now?.change === "delete") return [];
      // The thread is news, and a text that is still to be sent stays.
      if (now?.change) {
        const { body } = now.comment;
        return { ...now, comment: { ...comment, body } };
      }
      const steps = now?.steps ?? [];
      return { id, comment, sent: true, change: null, problem: null, steps };
    }),
    remove: records
      .filter(({ id, change }) => !change && !held.has(id))
      .map(({ id }) => id),
  };
}

/** @type {CommentStore} */
export const commentStore = {
  all() {
    return transact("readonly", (records) => records.filter(isRecord));
  },
  update(id, change) {
    return transact("readwrite", (records, store) => {
      const next = change(
        records.filter(isRecord).find((one) => one.id === id),
      );
      if (next === null) store.delete(id);
      else if (next) store.put(next);
    });
  },
  merge(comments) {
    return transact("readwrite", (records, store) => {
      const { put, remove } = merged(records.filter(isRecord), comments);
      for (const record of put) store.put(record);
      for (const id of remove) store.delete(id);
    });
  },
  forget(which) {
    return transact("readwrite", (records, store) => {
      if (which === "all") store.clear();
      else {
        for (const { id, change, steps } of records.filter(isRecord)) {
          if (!change && !steps?.length) store.delete(id);
        }
      }
    });
  },
};
