// @ts-check
// The shelf's requests to the server. The browser session cookie travels with every request, so a
// signed-in phone needs no token. Every failure, including no network, is reported as a plain
// outcome; nothing here throws into a surface.
import { apiFetch } from "../api.js";
import { field } from "../../shared/json.js";

/**
 * @template T
 * @typedef {{ ok: true, value: T } | { ok: false, status: number, message: string }} Fetched
 */

/**
 * A JSON request. The caller names the shape the endpoint documents.
 * @template T
 * @param {string} path
 * @param {RequestInit} [init]  A write; omitted, it is a read
 * @returns {Promise<Fetched<T>>}
 */
async function read(path, init = { headers: { accept: "application/json" } }) {
  let response;
  try {
    response = await apiFetch(path, { ...init, cache: "no-store" });
  } catch {
    return { ok: false, status: 0, message: "You are offline." };
  }
  if (!response.ok) {
    const detail = field(await response.json().catch(() => null), "detail");
    await response.body?.cancel().catch(() => {});
    return {
      ok: false,
      status: response.status,
      message:
        typeof detail === "string"
          ? detail
          : `The server answered ${response.status}.`,
    };
  }
  // This application's own server answered, with the body its endpoint documents.
  return { ok: true, value: /** @type {T} */ (await response.json()) };
}

/**
 * A change to the shelf.
 * @template T
 * @param {string} path
 * @param {unknown} body
 * @returns {Promise<Fetched<T>>}
 */
function write(path, body) {
  return read(path, {
    method: "PUT",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

/**
 * The account's lessons, newest first, and the IDs of those that the learner deleted for good.
 * The account's deleted lessons are in the same list, each with `deletedAt`.
 * @returns {Promise<Fetched<{ lessons: import("./shelf-model.js").RemoteLesson[], erased: string[] }>>}
 */
export async function fetchShelf() {
  /** @type {Fetched<import("../../shared/api/v1.d.ts").ShelfReply>} */
  const fetched = await read("/api/v1/shelf");
  if (!fetched.ok) return fetched;
  const { lessons, deleted = [], erased = [] } = fetched.value;
  return { ok: true, value: { lessons: [...lessons, ...deleted], erased } };
}

/**
 * Put deleted lessons back on the shelf.
 * @param {string[]} lessonIds
 * @returns {Promise<Fetched<import("../../shared/api/v1.d.ts").RestoreReply>>}
 */
export function restoreLessons(lessonIds) {
  return write("/api/v1/shelf/restore", { lessonIds });
}

/**
 * Delete archived or deleted lessons for good.
 * @param {string[]} lessonIds
 * @returns {Promise<Fetched<import("../../shared/api/v1.d.ts").EraseReply>>}
 */
export function eraseLessons(lessonIds) {
  return write("/api/v1/shelf/erase", { lessonIds });
}

/**
 * Put lessons away, or bring them back.
 * @param {string[]} lessonIds
 * @param {boolean} archived
 * @returns {Promise<Fetched<import("../../shared/api/v1.d.ts").ArchiveReply>>}
 */
export function setArchived(lessonIds, archived) {
  return write("/api/v1/shelf/archive", { lessonIds, archived });
}

/**
 * Add tags to lessons and take tags off them.
 * @param {string[]} lessonIds
 * @param {{ add?: string[], remove?: string[] }} change
 * @returns {Promise<Fetched<import("../../shared/api/v1.d.ts").TagsChangedReply>>}
 */
export function changeTags(lessonIds, change) {
  return write("/api/v1/shelf/tags", { lessonIds, ...change });
}

/**
 * One immutable Lesson Revision's content, ready to cache, and who sent it.
 * @param {string} lessonId
 * @param {string} revisionId
 * @returns {Promise<Fetched<{ lesson: import("../../shared/lessons/types.d.ts").Lesson, origin: import("../storage/repository.js").Origin }>>}
 */
export async function fetchRevision(lessonId, revisionId) {
  /** @type {Fetched<import("../../shared/api/v1.d.ts").RevisionReply>} */
  const stored = await read(
    `/api/v1/lessons/${encodeURIComponent(lessonId)}/revisions/${encodeURIComponent(
      revisionId,
    )}`,
  );
  if (!stored.ok) return stored;
  const { content: lesson, agent, createdAt } = stored.value;
  return { ok: true, value: { lesson, origin: { agent, createdAt } } };
}
