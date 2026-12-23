// Server-rendered page shells. The browser app owns navigation inside them.
import type { Dependencies } from "../dependencies.ts";
import { html } from "../http.ts";
import { FIXTURE_OWNER_ID } from "../repositories/lessons.ts";
import { closedPage, page } from "../views/page.ts";
import { type Route, route } from "./route.ts";

export function pageRoutes(dependencies: Dependencies): Route[] {
  /**
   * The shell inlines one lesson so the first paint needs no second request: at a learning URL the
   * newest revision of that lesson, and otherwise the account's featured one. The app keeps what it is
   * given, so a signed-in account is only given a lesson of its own.
   * The browser app still decides which cached revision the learner is pinned to. A visitor who
   * is not signed in gets the first page, which holds no lesson.
   */
  const shell = async (request: Request) => {
    const lessonId = new URL(request.url).pathname.match(
      /^\/learn\/([^/]+)/,
    )?.[1];
    const session = await dependencies.sessions.read(request);
    if (!session && dependencies.guests === "closed") {
      return html(closedPage());
    }
    const owned =
      session && lessonId
        ? await dependencies.lessons.latestRevision(session.accountId, lessonId)
        : null;
    const lesson =
      owned?.content ??
      (await dependencies.lessons.featured(
        session?.accountId ?? FIXTURE_OWNER_ID,
      ));
    return html(
      page(
        lesson,
        {
          signedIn: session != null,
          displayName: session?.displayName ?? null,
          accountId: session?.accountId,
        },
        owned && { agent: owned.agent, createdAt: owned.createdAt },
      ),
    );
  };
  return [
    route("GET", "/", shell),
    route("GET", "/learn/*", shell),
    route("GET", "/settings", shell),
    route("GET", "/deleted", shell),
    route("GET", "/memory", shell),
  ];
}
