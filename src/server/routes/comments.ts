// What the learner wrote for their agents. Agents read it with a label or a token; only the learner's
// own browser writes, so an agent can trust that a comment is from its user.
import type { CommentsReply } from "../../shared/api/v1.d.ts";
import {
  commentBody,
  MAX_COMMENT,
  MAX_COMMENTS,
  readComment,
} from "../../shared/comments/comment.js";
import { field } from "../../shared/json.js";
import { authorize, learner } from "../agents/access.ts";
import type { Dependencies } from "../dependencies.ts";
import { json, jsonBody, problem } from "../http.ts";
import type { CommentQuery } from "../repositories/comments.ts";
import { type Route, route } from "./route.ts";

const WEEK_MS = 7 * 86_400_000;
/** Comments on one page. At their longest, 200 stay under what one reply on Vercel can carry. */
export const COMMENTS_PAGE = 200;

/** A time as an agent writes it: ISO 8601, or milliseconds. */
function time(text: string): number | null {
  const value = /^\d+$/.test(text) ? Number(text) : Date.parse(text);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** The cursor is opaque to the caller: the last comment's change and ID. */
function readCursor(text: string): CommentQuery["after"] | "invalid" {
  const [, changedAt, id] = text.match(/^(\d{1,15})\.([0-9a-f-]{36})$/) ?? [];
  return id ? { changedAt: Number(changedAt), id } : "invalid";
}

function readQuery(url: URL, now: number): CommentQuery | string {
  const { searchParams: query } = url;
  const cursor = query.get("cursor");
  const after = cursor === null ? null : readCursor(cursor);
  if (after === "invalid") {
    return "Send cursor exactly as the page before gave it.";
  }
  const since = query.get("since");
  const until = query.get("until");
  const from = since === null ? now - WEEK_MS : time(since);
  const to = until === null ? Number.MAX_SAFE_INTEGER : time(until);
  if (from === null || to === null) {
    return "Send since and until as times, such as 2026-12-22T00:00:00Z.";
  }
  return {
    since: from,
    until: to,
    surface: query.get("surface"),
    after,
    limit: COMMENTS_PAGE + 1,
  };
}

const NO_COMMENT = "No such comment on this account.";
const LONG = `A comment is 1 to ${MAX_COMMENT} characters.`;

export function commentRoutes(dependencies: Dependencies): Route[] {
  const { comments } = dependencies;
  const privately = { "cache-control": "private, no-store" };
  const writer = (request: Request) =>
    learner(request, dependencies, "write comments");

  return [
    route("GET", "/api/v1/comments", async (request) => {
      const caller = await authorize(request, dependencies, {
        scope: "lessons:read",
        labels: "read",
      });
      if (caller instanceof Response) return caller;
      const query = readQuery(new URL(request.url), Date.now());
      if (typeof query === "string") {
        return problem(422, "Invalid comment query", query);
      }
      const found = await comments.list(caller.accountId, query);
      const page = found.slice(0, COMMENTS_PAGE);
      const last = page.at(-1);
      return json(
        {
          comments: page,
          cursor:
            found.length > page.length && last
              ? `${last.changedAt}.${last.id}`
              : null,
        } satisfies CommentsReply,
        200,
        privately,
      );
    }),

    route("POST", "/api/v1/comments", async (request) => {
      const accountId = await writer(request);
      if (accountId instanceof Response) return accountId;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      const comment = readComment(parsed);
      if (typeof comment === "string") {
        return problem(422, "Invalid comment", comment);
      }
      // A device that was offline can send one for a lesson that is gone for good. It drops the comment then.
      const { lessonId } = comment.context;
      if (
        typeof lessonId === "string" &&
        (await dependencies.erasures.erased(accountId)).includes(lessonId)
      ) {
        return problem(
          404,
          "Not found",
          "The lesson this comment is about was deleted for good.",
          { code: "lesson.erased" },
        );
      }
      const outcome = await comments.save(accountId, comment);
      if (outcome.ok) return json(outcome.comment, 201, privately);
      return outcome.reason === "taken"
        ? problem(409, "ID in use", "Make a new ID for this comment.", {
            code: "comment.taken",
          })
        : problem(
            409,
            "Too many comments",
            `An account can have ${MAX_COMMENTS} comments. Delete some first.`,
            { code: "comments.limit" },
          );
    }),

    route("PUT", "/api/v1/comments/:commentId", async (request, params) => {
      const accountId = await writer(request);
      if (accountId instanceof Response) return accountId;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      const body = commentBody(field(parsed, "body"));
      if (!body) return problem(422, "Invalid comment", LONG);
      const comment = await comments.edit(accountId, params.commentId, body);
      return comment
        ? json(comment, 200, privately)
        : problem(404, "Not found", NO_COMMENT);
    }),

    route("DELETE", "/api/v1/comments/:commentId", async (request, params) => {
      const accountId = await writer(request);
      if (accountId instanceof Response) return accountId;
      // Gone is what was asked for, so a comment that is not there is no error.
      await comments.remove(accountId, params.commentId);
      return new Response(null, { status: 204, headers: privately });
    }),
  ];
}
