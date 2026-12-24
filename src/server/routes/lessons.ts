// Lesson API: public resolution, authenticated immutable drafts, and the reads the phone shelf
// needs. The resolver always reruns here. Writes take a bearer token; reads take the browser
// session cookie or a bearer token, through the one current-account resolver.
import type {
  ArchiveReply,
  EraseReply,
  LessonDeletedReply,
  LessonsReply,
  RestoreReply,
  RevisedReply,
  RevisionReply,
  ShelfReply,
  TagsChangedReply,
  TagsReply,
} from "../../shared/api/v1.d.ts";
import { isRecord } from "../../shared/json.js";
import { MAX_TAG_LENGTH, normalizeTag } from "../../shared/lessons/tags.js";
import { resolveLesson } from "../../shared/authoring/resolver.js";
import { readNotes } from "../tunes.ts";
import {
  agentProblem,
  authorize,
  type Caller,
  change,
  learner,
} from "../agents/access.ts";
import type { Dependencies } from "../dependencies.ts";
import { DeletedLessonError } from "../errors.ts";
import { crossSite, json, jsonBody, problem } from "../http.ts";
import { effectOf, shelfProgress } from "../progress/standing.ts";
import type { PlannedChange } from "../repositories/agents.ts";
import type {
  LessonStanding,
  ResolvedLesson,
  StoredRevision,
  TagChange,
} from "../repositories/lessons.ts";
import { type Route, route } from "./route.ts";

export const READ_SCOPE = "lessons:read";
export const WRITE_SCOPE = "lessons:write";

/** The most lessons one archive or tag request may name. */
export const MAX_NAMED_LESSONS = 500;
/** The most tags one request may add and remove together. */
export const MAX_NAMED_TAGS = 20;

/** The account behind a read, or the problem to send. */
async function reader(
  request: Request,
  dependencies: Dependencies,
): Promise<string | Response> {
  const caller = await authorize(request, dependencies, {
    scope: READ_SCOPE,
    labels: "read",
  });
  return caller instanceof Response ? caller : caller.accountId;
}

/** Who sends a lesson document: an agent, with a token or a label. The browser never does. */
function author(
  request: Request,
  dependencies: Dependencies,
): Promise<Caller | Response> {
  return authorize(request, dependencies, {
    scope: WRITE_SCOPE,
    labels: "change",
    browser: false,
  });
}

/** Who changes the shelf: the learner in the browser, or an agent. */
function filer(
  request: Request,
  dependencies: Dependencies,
): Promise<Caller | Response> {
  return authorize(request, dependencies, {
    scope: WRITE_SCOPE,
    labels: "change",
  });
}

/** Reads for one account are never shared through a cache. */
function privateJson(value: unknown): Response {
  return json(value, 200, { "cache-control": "private, no-store" });
}

/** Read and resolve the request body. Returns the response to send when it is not a valid lesson. */
async function resolvedBody(
  request: Request,
): Promise<ResolvedLesson | Response> {
  const parsed = await jsonBody(request);
  if (parsed instanceof Response) return parsed;
  const resolved = await resolveLesson(parsed, readNotes);
  if (!resolved.valid || !resolved.normalizedLesson || !resolved.fingerprint) {
    return json(resolved, 422);
  }
  return resolved as ResolvedLesson;
}

/** The lessons a request names, each once, or null when it does not name 1 to MAX_NAMED_LESSONS. */
function namedLessons(ids: unknown): string[] | null {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > MAX_NAMED_LESSONS ||
    !ids.every((id): id is string => typeof id === "string" && id.length > 0)
  )
    return null;
  return [...new Set(ids)];
}

/** What an archive request names, or null when the body is not one. */
function archiveRequest(
  body: unknown,
): { lessonIds: string[]; archived: boolean } | null {
  if (!isRecord(body) || typeof body.archived !== "boolean") return null;
  const lessonIds = namedLessons(body.lessonIds);
  return lessonIds && { lessonIds, archived: body.archived };
}

/** What a tag request names, its tags normalized, or what is wrong with it. */
function tagRequest(
  body: unknown,
): ({ lessonIds: string[] } & TagChange) | string {
  const shape = `Send lessonIds, 1 to ${MAX_NAMED_LESSONS} lesson IDs, and add, remove or both, 1 to ${MAX_NAMED_TAGS} tags in all.`;
  if (!isRecord(body)) return shape;
  const lessonIds = namedLessons(body.lessonIds);
  const { add = [], remove = [] } = body;
  if (!lessonIds || !Array.isArray(add) || !Array.isArray(remove)) return shape;
  const count = add.length + remove.length;
  if (!count || count > MAX_NAMED_TAGS) return shape;
  const change: TagChange = { add: [], remove: [] };
  for (const [list, named] of [
    [change.add, add],
    [change.remove, remove],
  ]) {
    for (const text of named) {
      const tag = typeof text === "string" ? normalizeTag(text) : null;
      if (!tag) {
        return `${JSON.stringify(text)} cannot be a tag. A tag has 1 to ${MAX_TAG_LENGTH} characters: letters, digits and . + # _ -, starting with a letter or a digit.`;
      }
      if (!list.includes(tag)) list.push(tag);
    }
  }
  return { lessonIds, ...change };
}

function created(stored: RevisionReply | RevisedReply): Response {
  const location = `/api/v1/lessons/${stored.lessonId}/revisions/${stored.revisionId}`;
  return json(stored, 201, { location });
}

/** The reply to an update, with what it means for a learner who had started the lesson. */
async function revised(
  dependencies: Dependencies,
  accountId: string,
  stored: StoredRevision,
): Promise<Response> {
  const effect = await effectOf(dependencies, accountId, stored);
  return created({ ...stored, effect } satisfies RevisedReply);
}

/** The answer to a read of a lesson that is not on the shelf: deleted, or not the account's at all. */
async function missing(
  { lessons }: Dependencies,
  accountId: string,
  lessonId: string,
  detail: string,
): Promise<Response> {
  return (await lessons.isDeleted(accountId, lessonId))
    ? agentProblem(
        410,
        "Deleted lesson",
        "lesson.deleted",
        "This lesson was deleted. It can be restored on the page of deleted lessons, which Settings links to.",
      )
    : problem(404, "Not found", detail);
}

function notOnShelf(): Response {
  return problem(404, "Not found", "No such lesson on this shelf.");
}

/**
 * The named lessons a labeled call would change, each with what the log keeps of it, or null when
 * the account owns none of them. Only labeled calls are logged, so any other caller plans nothing.
 */
async function planned(
  { lessons }: Dependencies,
  caller: Caller,
  lessonIds: string[],
  before: (standing: LessonStanding) => unknown,
): Promise<PlannedChange[] | null> {
  if (!caller.label) return [];
  const owned = await lessons.standing(caller.accountId, lessonIds);
  if (!owned.length) return null;
  return owned.map((standing) => ({
    lessonId: standing.lessonId,
    before: before(standing),
  }));
}

/** The reply to an agent that sends a document the account already has. It changes nothing, so it is not logged. */
async function alreadyStored(
  { lessons }: Dependencies,
  caller: Caller,
  resolved: ResolvedLesson,
  lessonId?: string,
): Promise<StoredRevision | null> {
  if (!caller.label) return null;
  const stored = await lessons.findByFingerprint(
    caller.accountId,
    resolved.fingerprint,
  );
  if (!stored) return null;
  if (await lessons.isDeleted(caller.accountId, stored.lessonId)) {
    throw new DeletedLessonError();
  }
  // An update with an earlier revision's content brings that content back, which is a change.
  if (stored.lessonId === lessonId) {
    const newest = await lessons.latestRevision(caller.accountId, lessonId);
    if (newest && newest.revisionId !== stored.revisionId) return null;
  }
  return stored;
}

export function lessonRoutes(dependencies: Dependencies): Route[] {
  return [
    route("POST", "/api/v1/lesson-resolutions", async (request) => {
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      const resolved = await resolveLesson(parsed, readNotes);
      return json(resolved, resolved.valid ? 200 : 422);
    }),

    route("GET", "/api/v1/lessons", async (request) => {
      const accountId = await reader(request, dependencies);
      if (accountId instanceof Response) return accountId;
      return privateJson({
        revisions: await dependencies.lessons.listMine(accountId),
      } satisfies LessonsReply);
    }),

    route("GET", "/api/v1/shelf", async (request) => {
      const accountId = await reader(request, dependencies);
      if (accountId instanceof Response) return accountId;
      const [lessons, deleted, erased] = await Promise.all([
        dependencies.lessons.shelf(accountId),
        dependencies.lessons.deletedLessons(accountId),
        dependencies.erasures.erased(accountId),
      ]);
      const progress = await shelfProgress(dependencies, accountId, [
        ...lessons,
        ...deleted,
      ]);
      const withProgress = <T extends { lessonId: string }>(lesson: T) => ({
        ...lesson,
        progress: progress.get(lesson.lessonId) ?? null,
      });
      return privateJson({
        lessons: lessons.map(withProgress),
        deleted: deleted.map(withProgress),
        erased,
      } satisfies ShelfReply);
    }),

    route("PUT", "/api/v1/shelf/restore", async (request) => {
      const accountId = await learner(
        request,
        dependencies,
        "restore a lesson",
      );
      if (accountId instanceof Response) return accountId;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      const lessonIds = isRecord(parsed)
        ? namedLessons(parsed.lessonIds)
        : null;
      if (!lessonIds) {
        return problem(
          422,
          "Invalid restore request",
          `Send lessonIds, 1 to ${MAX_NAMED_LESSONS} lesson IDs.`,
        );
      }
      const count = await dependencies.lessons.restore(accountId, lessonIds);
      if (!count) return notOnShelf();
      return privateJson({ count } satisfies RestoreReply);
    }),

    route("PUT", "/api/v1/shelf/erase", async (request) => {
      const accountId = await learner(
        request,
        dependencies,
        "delete a lesson for good",
      );
      if (accountId instanceof Response) return accountId;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      const lessonIds = isRecord(parsed)
        ? namedLessons(parsed.lessonIds)
        : null;
      if (!lessonIds) {
        return problem(
          422,
          "Invalid request to delete for good",
          `Send lessonIds, 1 to ${MAX_NAMED_LESSONS} lesson IDs.`,
        );
      }
      const erased = await dependencies.erasures.erase(accountId, lessonIds);
      if (!erased.length) {
        return problem(
          404,
          "Not found",
          "None of these is an archived or deleted lesson of this account.",
        );
      }
      return privateJson({ erased } satisfies EraseReply);
    }),

    route("PUT", "/api/v1/shelf/archive", async (request) => {
      const refused = crossSite(request);
      if (refused) return refused;
      const caller = await filer(request, dependencies);
      if (caller instanceof Response) return caller;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      const named = archiveRequest(parsed);
      if (!named) {
        return problem(
          422,
          "Invalid archive request",
          `Send lessonIds, 1 to ${MAX_NAMED_LESSONS} lesson IDs, and archived, true or false.`,
        );
      }
      const changes = await planned(
        dependencies,
        caller,
        named.lessonIds,
        ({ archived }) => ({ archived }),
      );
      if (!changes) return notOnShelf();
      const count = await change(
        request,
        dependencies,
        caller,
        "archive",
        changes,
        () =>
          dependencies.lessons.setArchived(
            caller.accountId,
            named.lessonIds,
            named.archived,
          ),
      );
      if (count instanceof Response) return count;
      if (!count) return notOnShelf();
      return privateJson({
        archived: named.archived,
        count,
      } satisfies ArchiveReply);
    }),

    route("PUT", "/api/v1/shelf/tags", async (request) => {
      const refused = crossSite(request);
      if (refused) return refused;
      const caller = await filer(request, dependencies);
      if (caller instanceof Response) return caller;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      const named = tagRequest(parsed);
      if (typeof named === "string") {
        return problem(422, "Invalid tag request", named);
      }
      const { lessonIds, ...tagChange } = named;
      const changes = await planned(
        dependencies,
        caller,
        lessonIds,
        ({ tags }) => ({ tags }),
      );
      if (!changes) return notOnShelf();
      const lessons = await change(
        request,
        dependencies,
        caller,
        "tags",
        changes,
        () =>
          dependencies.lessons.setTags(caller.accountId, lessonIds, tagChange),
      );
      if (lessons instanceof Response) return lessons;
      if (!lessons.length) return notOnShelf();
      return privateJson({ lessons } satisfies TagsChangedReply);
    }),

    route("GET", "/api/v1/tags", async (request) => {
      const accountId = await reader(request, dependencies);
      if (accountId instanceof Response) return accountId;
      return privateJson({
        tags: await dependencies.lessons.tags(accountId),
      } satisfies TagsReply);
    }),

    route("POST", "/api/v1/lessons", async (request) => {
      const caller = await author(request, dependencies);
      if (caller instanceof Response) return caller;
      const resolved = await resolvedBody(request);
      if (resolved instanceof Response) return resolved;
      const known = await alreadyStored(dependencies, caller, resolved);
      if (known) return created(known);
      const stored = await change(
        request,
        dependencies,
        caller,
        "add",
        [{ lessonId: null, before: null }],
        () =>
          dependencies.lessons.createLesson(
            caller.accountId,
            resolved,
            caller.label?.agent,
          ),
        ({ lessonId }) => lessonId,
      );
      return stored instanceof Response ? stored : created(stored);
    }),

    route(
      "POST",
      "/api/v1/lessons/:lessonId/revisions",
      async (request, { lessonId }) => {
        const caller = await author(request, dependencies);
        if (caller instanceof Response) return caller;
        const base = new URL(request.url).searchParams.get("base");
        if (caller.label && !base) {
          return agentProblem(
            400,
            "No base revision",
            "base.missing",
            "Name the revision you changed: add ?base= with the revisionId you read the lesson under. Nothing was stored.",
          );
        }
        const resolved = await resolvedBody(request);
        if (resolved instanceof Response) return resolved;
        const known = await alreadyStored(
          dependencies,
          caller,
          resolved,
          lessonId,
        );
        if (known) return await revised(dependencies, caller.accountId, known);
        const changes = await planned(
          dependencies,
          caller,
          [lessonId],
          ({ revisionId }) => ({ revisionId }),
        );
        if (!changes) {
          if (
            await dependencies.lessons.isDeleted(caller.accountId, lessonId)
          ) {
            throw new DeletedLessonError();
          }
          return problem(404, "Not found", "Lesson was not found.");
        }
        const stored = await change(
          request,
          dependencies,
          caller,
          "update",
          changes,
          () =>
            dependencies.lessons.createRevision(
              caller.accountId,
              lessonId,
              resolved,
              base ?? undefined,
              caller.label?.agent,
            ),
        );
        return stored instanceof Response
          ? stored
          : await revised(dependencies, caller.accountId, stored);
      },
    ),

    route("GET", "/api/v1/lessons/:lessonId", async (request, params) => {
      const accountId = await reader(request, dependencies);
      if (accountId instanceof Response) return accountId;
      const stored = await dependencies.lessons.latestRevision(
        accountId,
        params.lessonId,
      );
      return stored
        ? privateJson(stored)
        : await missing(
            dependencies,
            accountId,
            params.lessonId,
            "Lesson was not found.",
          );
    }),

    route("DELETE", "/api/v1/lessons/:lessonId", async (request, params) => {
      const caller = await author(request, dependencies);
      if (caller instanceof Response) return caller;
      const { lessons } = dependencies;
      const { lessonId } = params;
      const reply = () =>
        privateJson({
          lessonId,
          deleted: true,
          detail:
            "The lesson is off the shelf. Your user can restore it, with its tags and progress, on the page of deleted lessons, which Settings links to.",
        } satisfies LessonDeletedReply);
      // Deleting it again succeeds, changes nothing and leaves no trace.
      if (await lessons.isDeleted(caller.accountId, lessonId)) return reply();
      const changes = await planned(
        dependencies,
        caller,
        [lessonId],
        ({ revisionId }) => ({ revisionId }),
      );
      if (!changes) return notOnShelf();
      const gone = await change(
        request,
        dependencies,
        caller,
        "delete",
        changes,
        () =>
          lessons.deleteLesson(
            caller.accountId,
            lessonId,
            caller.label?.agent ?? null,
          ),
        (deleted) => (deleted ? "" : null),
      );
      if (gone instanceof Response) return gone;
      if (gone || (await lessons.isDeleted(caller.accountId, lessonId))) {
        return reply();
      }
      return notOnShelf();
    }),

    route(
      "GET",
      "/api/v1/lessons/:lessonId/revisions/:revisionId",
      async (request, params) => {
        const accountId = await reader(request, dependencies);
        if (accountId instanceof Response) return accountId;
        const stored = await dependencies.lessons.getRevision(
          accountId,
          params.lessonId,
          params.revisionId,
        );
        return stored
          ? privateJson(stored)
          : await missing(
              dependencies,
              accountId,
              params.lessonId,
              "Lesson Revision was not found.",
            );
      },
    ),
  ];
}
