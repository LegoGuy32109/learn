// One account identity for both credentials. A browser presents the session cookie;
// an agent presents a bearer token. Later tickets (shelf, sync) call this and never
// look at the cookie or the header themselves.

import type { Dependencies } from "../dependencies.ts";

export interface CurrentAccount {
  accountId: string;
  via: "cookie" | "bearer";
  displayName: string | null;
  scopes: string[];
  /** The prefix of the bearer token, when one opened the account. */
  tokenPrefix: string | null;
}

/**
 * Resolve the account behind a request. The cookie wins when present and valid.
 * A bearer token must carry `requiredScope`; `forbidden` reports a valid token without it. With
 * `browser` false the cookie does not count: only agents send lesson documents.
 */
export async function currentAccount(
  request: Request,
  dependencies: Pick<Dependencies, "auth" | "sessions">,
  requiredScope: string,
  browser = true,
): Promise<CurrentAccount | { forbidden: true } | null> {
  const session = browser ? await dependencies.sessions.read(request) : null;
  if (session) {
    return {
      accountId: session.accountId,
      via: "cookie",
      displayName: session.displayName,
      scopes: [],
      tokenPrefix: null,
    };
  }
  if (!request.headers.get("authorization")) return null;
  const result = await dependencies.auth.authenticate(request, requiredScope);
  if (result.ok) {
    return {
      accountId: result.principal.accountId,
      via: "bearer",
      displayName: null,
      scopes: result.principal.scopes,
      tokenPrefix: result.principal.tokenPrefix ?? null,
    };
  }
  if (result.reason === "forbidden") return { forbidden: true };
  return null;
}
