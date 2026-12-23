// Identity routes: one-time links for a new device, the list of devices, the recovery code, passkey registration and sign-in
// ceremonies, the browser session they issue, and the start and end of an account. Agents keep using bearer tokens;
// these routes give a browser the same account through a signed cookie.
import type {
  DevicesReply,
  InviteReply,
  RecoveryCodeReply,
  RecoveryReply,
  SessionReply,
} from "../../shared/api/v1.d.ts";
import { authorize, callerAddress, learner } from "../agents/access.ts";
import type { Dependencies } from "../dependencies.ts";
import { crossSite, json, jsonBody, problem } from "../http.ts";
import {
  INVITE_PATH_PREFIX,
  PasskeyError,
  type SignedIn,
} from "../identity/passkeys.ts";
import {
  type RelyingParty,
  relyingPartyFor,
} from "../identity/relying-party.ts";
import { invitePage } from "../views/invite.ts";
import { type Route, route } from "./route.ts";

export const INVITE_SCOPE = "account:owner";

function fromPasskeyError(error: unknown): Response {
  if (error instanceof PasskeyError) {
    return problem(
      error.status,
      error.title,
      error.message,
      error.code ? { code: error.code } : {},
    );
  }
  throw error;
}

/** The relying party for this request, or the problem to send when passkeys cannot work on this origin. */
function relyingParty(
  request: Request,
  dependencies: Dependencies,
): RelyingParty | Response {
  const rp = relyingPartyFor(request, dependencies.relyingParty);
  if (rp) return rp;
  return problem(
    501,
    "Passkeys unavailable",
    "Passkeys work only on the configured origin. Open the site at its canonical address.",
  );
}

function body(parsed: unknown): Record<string, unknown> {
  return parsed && typeof parsed === "object"
    ? (parsed as Record<string, unknown>)
    : {};
}

export function identityRoutes(dependencies: Dependencies): Route[] {
  const { accounts, passkeys, sessions } = dependencies;

  const signIn = async (
    request: Request,
    { account, credentialId, recoveryCode }: SignedIn,
    status = 200,
  ): Promise<Response> => {
    const { id: accountId, displayName } = account;
    const cookie = await sessions.issue(request, {
      accountId,
      displayName,
      passkeyId: credentialId,
    });
    return json(
      {
        signedIn: true,
        displayName,
        ...(recoveryCode ? { recoveryCode } : {}),
      } satisfies SessionReply,
      status,
      { "set-cookie": cookie, "cache-control": "private, no-store" },
    );
  };
  const privately = { "cache-control": "private, no-store" };

  return [
    route("POST", "/api/v1/sign-in-invites", async (request) => {
      const caller = await authorize(request, dependencies, {
        scope: INVITE_SCOPE,
        labels: "none",
      });
      if (caller instanceof Response) return caller;
      // Without a token it was the browser session, which another site must not use.
      const refused = caller.tokenPrefix === null ? crossSite(request) : null;
      if (refused) return refused;
      try {
        const minted = await passkeys.mintInvite(
          caller.accountId,
          caller.tokenPrefix,
        );
        const url = new URL(minted.path, request.url).href;
        return json(
          {
            url,
            path: minted.path,
            expiresAt: minted.expiresAt,
          } satisfies InviteReply,
          201,
          { "cache-control": "private, no-store" },
        );
      } catch (error) {
        return fromPasskeyError(error);
      }
    }),

    route("GET", `${INVITE_PATH_PREFIX}:token`, async (_request, params) => {
      let lookup = await passkeys.lookupInvite(params.token);
      // A recovery goes on where the code was typed, which then shows the new one. It is not a link.
      if (lookup.state === "valid" && lookup.invite.recoveryHash) {
        lookup = { state: "unknown" };
      }
      const status =
        lookup.state === "valid" ? 200 : lookup.state === "unknown" ? 404 : 410;
      return new Response(invitePage(lookup, params.token), {
        status,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "private, no-store",
        },
      });
    }),

    route("POST", "/api/v1/passkeys/registration-options", async (request) => {
      const refused = crossSite(request);
      if (refused) return refused;
      const rp = relyingParty(request, dependencies);
      if (rp instanceof Response) return rp;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      try {
        const options = await passkeys.registrationOptions(
          rp,
          String(body(parsed).invite ?? ""),
        );
        return json({ options }, 200, { "cache-control": "private, no-store" });
      } catch (error) {
        return fromPasskeyError(error);
      }
    }),

    route("POST", "/api/v1/passkeys/registrations", async (request) => {
      const refused = crossSite(request);
      if (refused) return refused;
      const rp = relyingParty(request, dependencies);
      if (rp instanceof Response) return rp;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      try {
        const signedIn = await passkeys.register(
          rp,
          String(body(parsed).invite ?? ""),
          body(parsed).credential,
          request.headers.get("user-agent"),
        );
        return await signIn(request, signedIn);
      } catch (error) {
        return fromPasskeyError(error);
      }
    }),

    route("POST", "/api/v1/accounts/options", async (request) => {
      const refused = crossSite(request);
      if (refused) return refused;
      const rp = relyingParty(request, dependencies);
      if (rp instanceof Response) return rp;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      try {
        const options = await passkeys.signUpOptions(
          rp,
          body(parsed).displayName,
          callerAddress(request) ?? "unknown",
        );
        return json({ options }, 200, privately);
      } catch (error) {
        return fromPasskeyError(error);
      }
    }),

    route("POST", "/api/v1/accounts", async (request) => {
      const refused = crossSite(request);
      if (refused) return refused;
      const rp = relyingParty(request, dependencies);
      if (rp instanceof Response) return rp;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      try {
        const signedIn = await passkeys.signUp(
          rp,
          body(parsed).displayName,
          body(parsed).credential,
          callerAddress(request) ?? "unknown",
          request.headers.get("user-agent"),
        );
        return await signIn(request, signedIn, 201);
      } catch (error) {
        return fromPasskeyError(error);
      }
    }),

    route("GET", "/api/v1/passkeys", async (request) => {
      const accountId = await learner(request, dependencies, "see devices");
      if (accountId instanceof Response) return accountId;
      const [{ credentials, recoveryCodeMadeAt }, session] = await Promise.all([
        passkeys.waysIn(accountId),
        sessions.read(request),
      ]);
      return json(
        {
          devices: credentials.map(({ id, name, createdAt, lastUsedAt }) => ({
            id,
            name,
            createdAt,
            lastUsedAt,
            current: id === session?.passkeyId,
          })),
          recoveryCodeMadeAt,
        } satisfies DevicesReply,
        200,
        privately,
      );
    }),

    route("DELETE", "/api/v1/passkeys/:passkeyId", async (request, params) => {
      const accountId = await learner(request, dependencies, "remove devices");
      if (accountId instanceof Response) return accountId;
      try {
        await passkeys.remove(accountId, params.passkeyId);
        return new Response(null, { status: 204, headers: privately });
      } catch (error) {
        return fromPasskeyError(error);
      }
    }),

    route("DELETE", "/api/v1/account", async (request) => {
      const accountId = await learner(
        request,
        dependencies,
        "delete an account",
      );
      if (accountId instanceof Response) return accountId;
      await accounts.remove(accountId);
      return new Response(null, {
        status: 204,
        headers: { ...privately, "set-cookie": sessions.clear(request) },
      });
    }),

    route("POST", "/api/v1/recovery-code", async (request) => {
      const accountId = await learner(
        request,
        dependencies,
        "make a recovery code",
      );
      if (accountId instanceof Response) return accountId;
      return json(
        (await passkeys.makeRecoveryCode(
          accountId,
        )) satisfies RecoveryCodeReply,
        201,
        privately,
      );
    }),

    route("POST", "/api/v1/recoveries", async (request) => {
      const refused = crossSite(request);
      if (refused) return refused;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      try {
        const { token, expiresAt } = await passkeys.recover(
          body(parsed).code,
          callerAddress(request) ?? "unknown",
        );
        return json(
          { invite: token, expiresAt } satisfies RecoveryReply,
          201,
          privately,
        );
      } catch (error) {
        return fromPasskeyError(error);
      }
    }),

    route(
      "POST",
      "/api/v1/passkeys/authentication-options",
      async (request) => {
        const refused = crossSite(request);
        if (refused) return refused;
        const rp = relyingParty(request, dependencies);
        if (rp instanceof Response) return rp;
        const options = await passkeys.authenticationOptions(rp);
        return json({ options }, 200, { "cache-control": "private, no-store" });
      },
    ),

    route("POST", "/api/v1/passkeys/authentications", async (request) => {
      const refused = crossSite(request);
      if (refused) return refused;
      const rp = relyingParty(request, dependencies);
      if (rp instanceof Response) return rp;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      try {
        const signedIn = await passkeys.authenticate(
          rp,
          body(parsed).credential,
          request.headers.get("user-agent"),
        );
        return await signIn(request, signedIn);
      } catch (error) {
        return fromPasskeyError(error);
      }
    }),

    route("GET", "/api/v1/session", async (request) => {
      const session = await sessions.read(request);
      return json(
        {
          signedIn: session != null,
          displayName: session?.displayName ?? null,
        } satisfies SessionReply,
        200,
        { "cache-control": "private, no-store" },
      );
    }),

    route("DELETE", "/api/v1/session", (request) => {
      const refused = crossSite(request);
      if (refused) return refused;
      return json(
        { signedIn: false, displayName: null } satisfies SessionReply,
        200,
        {
          "set-cookie": sessions.clear(request),
          "cache-control": "private, no-store",
        },
      );
    }),
  ];
}
