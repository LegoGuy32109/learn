// Composition point: wires the domain route groups into one request handler.
// Bootstrap (server.ts) chooses the adapters; this file only composes.
import type { Lesson } from "./shared/lessons/types.d.ts";
import type { Dependencies } from "./server/dependencies.ts";
import { RejectingAuthenticator } from "./server/auth.ts";
import {
  FIXTURE_OWNER_ID,
  FixtureLessonRepository,
} from "./server/repositories/lessons.ts";
import { MemoryAccountRepository } from "./server/repositories/accounts.ts";
import { MemoryAgentRepository } from "./server/repositories/agents.ts";
import { MemoryErasureRepository } from "./server/repositories/erasures.ts";
import { MemoryCommentRepository } from "./server/repositories/comments.ts";
import { MemoryNoteRepository } from "./server/repositories/notes.ts";
import { MemoryIdentityRepository } from "./server/repositories/identity.ts";
import { MemoryProgressRepository } from "./server/repositories/progress.ts";
import { PasskeyService } from "./server/identity/passkeys.ts";
import {
  HmacSessionCookies,
  randomSessionKey,
} from "./server/identity/sessions.ts";
import { redactedErrorText } from "./server/identity/redaction.ts";
import {
  DeletedLessonError,
  NotFoundError,
  StaleRevisionError,
  LessonsFullError,
  TooManyLessonsError,
} from "./server/errors.ts";
import { problem } from "./server/http.ts";
import { API_REVISION, API_REVISION_HEADER } from "./shared/api/revision.js";
import type { OutdatedClientReply } from "./shared/api/v1.d.ts";
import { dispatch } from "./server/routes/route.ts";
import { pageRoutes } from "./server/routes/pages.ts";
import { discoveryRoutes } from "./server/routes/discovery.ts";
import { agentRoutes } from "./server/routes/agents.ts";
import { commentRoutes } from "./server/routes/comments.ts";
import { noteRoutes } from "./server/routes/notes.ts";
import { lessonRoutes } from "./server/routes/lessons.ts";
import { identityRoutes } from "./server/routes/identity.ts";
import { progressRoutes } from "./server/routes/progress.ts";
import { assetRoutes } from "./server/routes/assets.ts";
import { pwaRoutes } from "./server/routes/pwa.ts";
import { pluginRoutes } from "./server/routes/plugin.ts";

export type { Dependencies };

/** Every route the server serves, in dispatch order. Exported so tests can compare it with the OpenAPI document. */
export function composeRoutes(dependencies: Dependencies) {
  return [
    ...pageRoutes(dependencies),
    ...discoveryRoutes(),
    ...pluginRoutes(),
    ...agentRoutes(dependencies),
    ...commentRoutes(dependencies),
    ...noteRoutes(dependencies),
    ...lessonRoutes(dependencies),
    ...pwaRoutes(dependencies),
    ...identityRoutes(dependencies),
    ...progressRoutes(dependencies),
    ...assetRoutes(),
  ];
}

/** The response header that names the revision which served a request. */
export const REVISION_HEADER = "x-learn-revision";

/** One year, well over the 180 days ticket 14 requires. */
export const HSTS_VALUE = "max-age=31536000; includeSubDomains";

/** Headers every response carries regardless of transport. */
const ALWAYS_HEADERS: [string, string][] = [
  ["x-content-type-options", "nosniff"],
  ["referrer-policy", "same-origin"],
];

/**
 * Whether the request reached the application over HTTPS. Vercel terminates TLS at its edge and
 * hands Bun a plain `http:` request that says so in `x-forwarded-proto`. The plain `http://localhost` development server is
 * never secure, so a browser never remembers HSTS for the port-less localhost host.
 */
export function isSecureRequest(request: Request): boolean {
  if (new URL(request.url).protocol === "https:") return true;
  const forwarded = request.headers.get("x-forwarded-proto") ?? "";
  return forwarded.split(",")[0].trim().toLowerCase() === "https";
}

/**
 * The request as the visitor sent it. Behind Vercel's edge Bun sees `http:`, and every check that
 * compares the page's origin with the request URL (cross-site refusals, passkey origins, absolute
 * links, Secure cookies) would then see the wrong site.
 */
export function publicRequest(request: Request): Request {
  const url = new URL(request.url);
  if (url.protocol === "https:" || !isSecureRequest(request)) return request;
  url.protocol = "https:";
  return new Request(url, request);
}

/** The headers the wrapper adds to a response for this request. */
export function responseHeaders(
  request: Request,
  revision: string,
): [string, string][] {
  const headers: [string, string][] = [
    [REVISION_HEADER, revision],
    ...ALWAYS_HEADERS,
  ];
  if (isSecureRequest(request)) {
    headers.push(["strict-transport-security", HSTS_VALUE]);
  }
  return headers;
}

/** Set the wrapper's headers, copying the response when its headers are immutable. */
function withHeaders(
  response: Response,
  headers: [string, string][],
): Response {
  try {
    for (const [name, value] of headers) response.headers.set(name, value);
    return response;
  } catch {
    const copy = new Response(response.body, response);
    for (const [name, value] of headers) copy.headers.set(name, value);
    return copy;
  }
}

/**
 * The refusal for a copy of the application older than this server's API revision, or null. Only
 * the browser application sends the revision header: an agent, a script or curl never does, and is
 * never refused. Signing out is always allowed, so a refused copy can finish resetting itself.
 */
export function outdatedClient(request: Request): Response | null {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return null;
  if (request.method === "DELETE" && url.pathname === "/api/v1/session") {
    return null;
  }
  const sent = request.headers.get(API_REVISION_HEADER);
  if (sent === null) return null;
  const revision = Number(sent);
  if (Number.isSafeInteger(revision) && revision >= API_REVISION) return null;
  const body: OutdatedClientReply = {
    type: "about:blank",
    title: "Application outdated",
    status: 409,
    detail:
      "This copy of the application is older than the server supports. It resets and reloads.",
    code: "client.outdated",
    revision: API_REVISION,
  };
  return new Response(JSON.stringify(body), {
    status: 409,
    headers: {
      "content-type": "application/problem+json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export function createApp(dependencies: Dependencies) {
  const revision = dependencies.revision ?? "local";
  const routes = composeRoutes(dependencies);
  async function respond(request: Request): Promise<Response> {
    const outdated = outdatedClient(request);
    if (outdated) return outdated;
    try {
      const response = await dispatch(routes, request);
      return (
        response ?? problem(404, "Not found", "No route matches this request.")
      );
    } catch (error) {
      if (error instanceof NotFoundError) {
        return problem(404, "Not found", error.message);
      }
      if (error instanceof DeletedLessonError) {
        return problem(409, "Deleted lesson", error.message, {
          code: "lesson.deleted",
        });
      }
      if (error instanceof LessonsFullError) {
        return problem(409, "No room for more lessons", error.message, {
          code: "lessons.full",
        });
      }
      if (error instanceof TooManyLessonsError) {
        return problem(409, "Too many lessons", error.message, {
          code: "lessons.limit",
        });
      }
      if (error instanceof StaleRevisionError) {
        return problem(409, "Stale revision", error.message, {
          code: "revision.stale",
          latestRevisionId: error.latestRevisionId,
        });
      }
      // A database or network failure anywhere in a handler, including inside
      // authentication, ends here as a 500 problem document. It is never a 401.
      console.error(redactedErrorText(error));
      return problem(
        500,
        "Internal server error",
        "The request could not be completed.",
      );
    }
  }
  return async function handler(received: Request): Promise<Response> {
    const request = publicRequest(received);
    return withHeaders(
      await respond(request),
      responseHeaders(request, revision),
    );
  };
}

/** The account the database-free application knows about. Tests sign it in with a passkey. */
export const FIXTURE_ACCOUNT = { id: FIXTURE_OWNER_ID, displayName: "Josh" };

/**
 * Database-free dependencies backed by the bundled demo fixture and in-memory identity
 * storage. Tests override members, for example `auth`, to exercise one route group.
 */
export async function fixtureDependencies(): Promise<Dependencies> {
  // The bundled demo fixture; tests/shared/learning_test.ts holds it to the Lesson shape.
  const fixture = JSON.parse(
    await Bun.file(
      new URL("../fixtures/lessons/browser-http-cache.json", import.meta.url),
    ).text(),
  ) as Lesson;
  const identity = new MemoryIdentityRepository([FIXTURE_ACCOUNT]);
  const lessons = new FixtureLessonRepository(fixture);
  const progress = new MemoryProgressRepository();
  const agents = new MemoryAgentRepository([FIXTURE_ACCOUNT]);
  const comments = new MemoryCommentRepository(agents);
  const notes = new MemoryNoteRepository(agents);
  const erasures = new MemoryErasureRepository(lessons, [
    progress,
    agents,
    comments,
  ]);
  return {
    accounts: new MemoryAccountRepository([
      lessons,
      progress,
      agents,
      comments,
      notes,
      erasures,
      identity,
    ]),
    lessons,
    erasures,
    progress,
    auth: new RejectingAuthenticator(),
    agents,
    comments,
    notes,
    sessions: new HmacSessionCookies(
      randomSessionKey(),
      Date.now,
      (account, passkey) => identity.sessionStands(account, passkey),
    ),
    passkeys: new PasskeyService(identity),
    relyingParty: null,
  };
}

/** Database-free application, used by browser and server tests. */
export const app = createApp(await fixtureDependencies());
